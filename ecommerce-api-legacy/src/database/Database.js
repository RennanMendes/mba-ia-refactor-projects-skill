const { AsyncLocalStorage } = require('async_hooks');
const sqlite3 = require('sqlite3');

// Adaptador de promessas sobre o driver sqlite3 (baseado em callbacks).
// Há uma única conexão: enquanto uma transação está aberta, consultas de outras
// requisições esperam ela terminar, para não entrarem no BEGIN/COMMIT de outra.
class Database {
    constructor(filename) {
        this.connection = new sqlite3.Database(filename);
        this.txContext = new AsyncLocalStorage();
        this.activeTransaction = null;
    }

    // Os chamadores testam isto num `while` e emitem o comando logo depois, sem outro `await`
    // no meio: assim nenhuma transação alheia começa entre a checagem e o comando.
    mustWait() {
        return !this.txContext.getStore() && this.activeTransaction;
    }

    exec(method, sql, params) {
        return new Promise((resolve, reject) => {
            if (method === 'run') {
                this.connection.run(sql, params, function onRun(err) {
                    if (err) return reject(err);
                    resolve({ lastId: this.lastID, changes: this.changes });
                });
                return;
            }
            this.connection[method](sql, params, (err, result) => (err ? reject(err) : resolve(result)));
        });
    }

    async run(sql, params = []) {
        while (this.mustWait()) await this.activeTransaction;
        return this.exec('run', sql, params);
    }

    async get(sql, params = []) {
        while (this.mustWait()) await this.activeTransaction;
        return this.exec('get', sql, params);
    }

    async all(sql, params = []) {
        while (this.mustWait()) await this.activeTransaction;
        return this.exec('all', sql, params);
    }

    // Executa fn em uma transação: COMMIT se tudo der certo, ROLLBACK se qualquer escrita falhar.
    async transaction(fn) {
        if (this.txContext.getStore()) return fn();

        while (this.activeTransaction) await this.activeTransaction;
        let release;
        this.activeTransaction = new Promise(resolve => { release = resolve; });
        try {
            return await this.txContext.run(true, async () => {
                await this.exec('run', 'BEGIN IMMEDIATE', []);
                try {
                    const result = await fn();
                    await this.exec('run', 'COMMIT', []);
                    return result;
                } catch (err) {
                    await this.exec('run', 'ROLLBACK', []).catch(() => {});
                    throw err;
                }
            });
        } finally {
            this.activeTransaction = null;
            release();
        }
    }

    close() {
        return new Promise((resolve, reject) => {
            this.connection.close(err => (err ? reject(err) : resolve()));
        });
    }
}

module.exports = Database;

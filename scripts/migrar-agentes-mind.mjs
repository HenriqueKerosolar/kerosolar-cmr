// Cria as tabelas da equipe de IA do Mind (agent_runs, agent_approvals) — pedido K1, 29/11/2026. Só ACRESCENTA
// (IF NOT EXISTS): rodar duas vezes não estraga nada; nenhuma tabela existente é alterada. SQL em scripts/agentes-mind.sql.
// Rodar ANTES de publicar o código que usa as tabelas (regra de convivência):
//   railway run node scripts/migrar-agentes-mind.mjs
import { readFileSync } from 'node:fs'
import pg from 'pg'

const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL não definida (rode com: railway run node scripts/migrar-agentes-mind.mjs)'); process.exit(1) }

const sql = readFileSync(new URL('./agentes-mind.sql', import.meta.url), 'utf8')
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  await client.query(sql)
  const { rows } = await client.query(`select table_name from information_schema.tables where table_schema='public' and table_name in ('agent_runs','agent_approvals') order by 1`)
  console.log(rows.length === 2 ? 'OK — tabelas da equipe de IA prontas: ' + rows.map((r) => r.table_name).join(', ') : 'ERRO — tabelas não encontradas')
} finally {
  await client.end()
}

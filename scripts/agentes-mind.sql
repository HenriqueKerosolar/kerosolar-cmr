-- Equipe de IA do Mind (pedido K1, 29/11/2026): registro LOCAL dos pedidos feitos ao Mind e das decisões de aprovação.
-- Só ACRESCENTA (IF NOT EXISTS): rodar duas vezes não estraga nada e nenhuma tabela existente é alterada.
-- Aplicar com: railway run node scripts/migrar-agentes-mind.mjs  (ANTES de publicar o código que usa as tabelas)
-- Colunas e índices idênticos aos models AgentRun/AgentApproval do prisma/schema.prisma (um `prisma db push` não muda nada).

-- Pedido feito PELA janela deste CRM. Só uma execução registrada aqui pode chamar as ferramentas crm.* (senão: unknown_client).
CREATE TABLE IF NOT EXISTS "agent_runs" (
    "id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "run_id" TEXT,
    "team" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "autonomy" INTEGER NOT NULL,
    "budget_cents" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "cost_cents" INTEGER,
    "note" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" BIGINT NOT NULL,
    "updated_at" BIGINT NOT NULL,
    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_runs_idempotency_key_key" ON "agent_runs"("idempotency_key");
CREATE UNIQUE INDEX IF NOT EXISTS "agent_runs_run_id_key" ON "agent_runs"("run_id");

-- Decisão da supervisão (administrador do CRM) sobre uma ação de efeito externo proposta pelo Mind. Gravada ANTES de ir ao Mind;
-- a ferramenta só executa com uma decisão "approve" para a MESMA operação, alvo e parâmetros (hash), uma vez (performed_key).
CREATE TABLE IF NOT EXISTS "agent_approvals" (
    "approval_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "params_hash" TEXT NOT NULL,
    "action_hash" TEXT NOT NULL,
    "summary" TEXT,
    "decision" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decided_by" TEXT NOT NULL,
    "decided_at" BIGINT NOT NULL,
    "performed_key" TEXT,
    "performed_ref" TEXT,
    "performed_at" BIGINT,
    "error" TEXT,
    CONSTRAINT "agent_approvals_pkey" PRIMARY KEY ("approval_id")
);
CREATE INDEX IF NOT EXISTS "agent_approvals_match" ON "agent_approvals"("run_id", "operation", "target", "params_hash");

-- Invariantes no banco (o Prisma não gerencia CHECK; o db push não os remove).
DO $$ BEGIN
  ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_decision_check" CHECK ("decision" IN ('approve', 'reject'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_status_check" CHECK ("status" IN ('deciding', 'decided', 'failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- aprovação usada só pode ter sido "approve"
DO $$ BEGIN
  ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_performed_check" CHECK ("performed_key" IS NULL OR "decision" = 'approve');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_autonomy_check" CHECK ("autonomy" IN (1, 2));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

import { AI_TASKS } from ".";

/**
 * AI-04 y MENU-11: tareas cuyas llamadas no suman en el presupuesto mensual del local
 * (`tenantBudget: false`). Siguen en `AiUsage` del local y cuentan en el tope global.
 */
export const OUTSIDE_TENANT_BUDGET_TASK_IDS: readonly string[] = Object.values(AI_TASKS)
  .filter((task) => (task as { tenantBudget?: boolean }).tenantBudget === false)
  .map((task) => task.id);

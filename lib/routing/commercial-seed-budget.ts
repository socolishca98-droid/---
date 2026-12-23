/** Budget arithmetic only: not wired to the routing generators. */
export const COMMERCIAL_SEED_BUDGET_NUMERATOR = 1
export const COMMERCIAL_SEED_BUDGET_DENOMINATOR = 4
export interface BudgetAllocation { ordinary:number; seeds:number; total:number }
export function allocateCommercialSeedBudget(total:number,enabled:boolean):BudgetAllocation {
 if(!Number.isSafeInteger(total)||total<0)throw new RangeError('invalid_state_budget')
 const seeds=enabled?Math.floor(total*COMMERCIAL_SEED_BUDGET_NUMERATOR/COMMERCIAL_SEED_BUDGET_DENOMINATOR):0
 return {ordinary:total-seeds,seeds,total}
}

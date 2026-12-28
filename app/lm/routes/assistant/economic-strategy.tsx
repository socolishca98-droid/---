import type { EconomicStrategy } from "@/lib/routing/economic-strategy"

/** Explanation only — values originate in the server/fallback strategy object. */
export function EconomicStrategyLine({ strategy }: { strategy: EconomicStrategy }) {
  const operating = strategy.operating
  return (
    <div className="mt-3 text-xs text-muted-foreground" aria-label="Экономическая стратегия">
      <p>
        Экономика: топливо {strategy.fuel.rubPerL === null ? "неизвестно" : `${strategy.fuel.rubPerL} ₽/л`} (
        {strategy.fuel.source}); работа машины{" "}
        {operating.rubPerKm === null ? "неизвестно" : `${operating.rubPerKm} ₽/км`} ({operating.source}); стратегия:{" "}
        {strategy.name === "server" ? "сервер" : "fallback"}.
        {operating.combined
          ? " Ставка единая, разбивка по статьям не задана."
          : ` Статьи: ${operating.articles?.map((item) => `${item.name} ${item.rubPerKm}`).join(", ")} ₽/км.`}
      </p>
      <p>
        Водитель: {strategy.driver.rule}
        {strategy.driver.details?.kind === "perKm" ? ` ${strategy.driver.details.perKm} ₽/км` : ""} (
        {strategy.driver.source}); платные участки при отсутствии разметки не начисляются.
      </p>
      <p>
        Порог: {strategy.threshold.rubPerKm} ₽/км ({strategy.threshold.source}; {strategy.threshold.basis}).
      </p>
      {strategy.divergence && <p className="text-amber-700">{strategy.divergence}</p>}
    </div>
  )
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Field, SelectField } from "@/components/form";
import { formatNaira, parseNairaToKobo } from "@/lib/money";
import { formatStock, MILLI, mulDiv, parseQuantity } from "@/lib/quantity";
import { STOCK_UNITS, UNIT_CHOICES, unitMany, unitOne, type StockUnit } from "@/lib/stock-units";

/** Above this, the total is shown as a warning: the cost is likely for the whole delivery, not one. */
const LARGE_TOTAL_KOBO = 10_000_000_00;

/**
 * Quantity and cost per unit for stock coming in, with the total worked out
 * as they are typed, so a total typed as the cost of one shows before saving.
 * With `unit` unset, the unit is chosen here too (adding an item).
 */
export function StockCostFields({
  unit: fixedUnit,
  quantityLabel,
  quantityHint,
}: {
  /** The item's unit. Leave out to show the unit choice. */
  unit?: string;
  quantityLabel?: string;
  quantityHint?: string;
}) {
  const [chosen, setChosen] = useState<StockUnit | "">("");
  const [quantity, setQuantity] = useState("");
  const [cost, setCost] = useState("");
  const anchor = useRef<HTMLDivElement>(null);

  // The form clears itself after a save, so the figures here clear with it.
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const clear = () => {
      setChosen("");
      setQuantity("");
      setCost("");
    };
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, []);

  const unit = fixedUnit ?? chosen;
  const one = unit ? unitOne(unit) : "unit";
  const many = unit ? unitMany(unit) : "units";
  const milli = quantity.trim() === "" ? null : parseQuantity(quantity);
  const costKobo = cost.trim() === "" ? null : parseNairaToKobo(cost);
  const total = milli && costKobo ? mulDiv(milli, costKobo, MILLI) : null;

  return (
    <div ref={anchor} className="space-y-4">
      {fixedUnit === undefined ? (
        <SelectField
          name="unit"
          label="Unit"
          value={chosen}
          onChange={(event) => setChosen(event.target.value as StockUnit)}
          hint="What one of it is. Pieces are for anything counted one by one."
        >
          <option value="" disabled>
            Choose…
          </option>
          {UNIT_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="quantity"
          label={quantityLabel ?? `Quantity (${many})`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          hint={quantityHint ?? (unit && !STOCK_UNITS[unit as StockUnit]?.parts ? `Whole ${many} only.` : undefined)}
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
        />
        <Field
          name="unitCost"
          label={`Cost per ${one} (₦)`}
          inputMode="decimal"
          autoComplete="off"
          hint={`The price of one ${one}, not the whole delivery. For the record only: it does not change any balance or the cash book.`}
          value={cost}
          onChange={(event) => setCost(event.target.value)}
        />
      </div>
      {total !== null && milli !== null ? (
        <p
          aria-live="polite"
          className={`rounded-lg px-3 py-2 text-sm ${
            total >= LARGE_TOTAL_KOBO ? "border border-warning-border bg-warning-wash font-semibold text-warning" : "bg-card-subtle text-ink"
          }`}
        >
          {unit ? formatStock(milli, unit) : `${quantity} ${many}`} × {formatNaira(costKobo!)} ={" "}
          <strong>{formatNaira(total)}</strong> in all.
          {total >= LARGE_TOTAL_KOBO ? ` Check this is right: the cost should be for one ${one}.` : ""}
        </p>
      ) : null}
    </div>
  );
}

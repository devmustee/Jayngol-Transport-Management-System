-- Units were typed in freely, so some items were saved in units such as "500".
-- Each item now uses a unit from a fixed list (src/lib/stock-units.ts). Known
-- words and their plurals keep their meaning; anything else becomes a piece.
UPDATE stock_items SET unit = CASE
  WHEN lower(btrim(unit)) IN ('litre', 'litres', 'liter', 'liters', 'l', 'ltr', 'ltrs') THEN 'litre'
  WHEN lower(btrim(unit)) IN ('tyre', 'tyres', 'tire', 'tires') THEN 'tyre'
  WHEN lower(btrim(unit)) IN ('set', 'sets') THEN 'set'
  WHEN lower(btrim(unit)) IN ('pair', 'pairs') THEN 'pair'
  WHEN lower(btrim(unit)) IN ('metre', 'metres', 'meter', 'meters', 'm') THEN 'metre'
  WHEN lower(btrim(unit)) IN ('kilogram', 'kilograms', 'kg', 'kgs') THEN 'kilogram'
  ELSE 'piece'
END;
--> statement-breakpoint
-- A unit that cannot be split is counted in whole ones, unless part of one is
-- already recorded: that is left as it is, to be corrected with a count.
UPDATE stock_items i SET whole_only = true
FROM stock_balances b
WHERE b.item_id = i.id
  AND i.unit IN ('piece', 'tyre', 'set', 'pair')
  AND b.quantity_milli % 1000 = 0
  AND i.reorder_level_milli % 1000 = 0;
--> statement-breakpoint
UPDATE stock_items SET whole_only = false WHERE unit IN ('litre', 'metre', 'kilogram');
--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_unit_known" CHECK (unit IN ('piece', 'litre', 'tyre', 'set', 'pair', 'metre', 'kilogram'));

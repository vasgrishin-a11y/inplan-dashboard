SELECT
  count() AS latest_live_rows,
  countIf(included) AS dashboard_operation_rows,
  min(update_date_time) AS oldest_live_update,
  max(update_date_time) AS newest_live_update,
  uniqExact(tuple(cost_of_demand)) AS order_cost_variants,
  groupUniqArray(20)(toString(cost_of_demand)) AS order_cost_values,
  min(abs(toFloat64(cost_of_demand))) AS order_cost_min_abs,
  max(abs(toFloat64(cost_of_demand))) AS order_cost_max_abs,
  abs(toFloat64(tupleElement(argMax(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order), tuple(update_date_time, ifNull(toString(order_operation_id), ''), ifNull(toString(resource), ''))), 2))) AS order_cost_latest_abs,
  uniqExact(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order)) AS order_finance_variants,
  toFloat64(tupleElement(argMax(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order), tuple(update_date_time, ifNull(toString(order_operation_id), ''), ifNull(toString(resource), ''))), 1)) AS order_revenue_latest,
  toFloat64(tupleElement(argMax(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order), tuple(update_date_time, ifNull(toString(order_operation_id), ''), ifNull(toString(resource), ''))), 3)) AS order_margin_latest,
  order_revenue_latest - order_cost_latest_abs - order_margin_latest AS finance_gap_latest,
  toFloat64(tupleElement(argMax(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order), tuple(update_date_time, ifNull(toString(order_operation_id), ''), ifNull(toString(resource), ''))), 4)) * abs(toFloat64(tupleElement(argMax(tuple(revenue, cost_of_demand, total_margin, results_sale, cost_per_unit_order), tuple(update_date_time, ifNull(toString(order_operation_id), ''), ifNull(toString(resource), ''))), 5))) AS shipment_times_unit_cost_latest,
  sumIf(ui_cost, included) AS detail_cost,
  detail_cost - order_cost_latest_abs AS detail_minus_order_cost_latest,
  sumIf(ui_cost, included AND op_type = 'procurement') AS procurement_cost,
  sumIf(ui_cost, included AND op_type = 'production') AS production_cost,
  sumIf(ui_cost, included AND op_type = 'movement') AS movement_cost,
  sumIf(ui_cost, included AND op_type = 'stock') AS stock_cost,
  sumIf(signed_rate_cost, included) AS signed_rate_cost_diagnostic,
  detail_cost - signed_rate_cost_diagnostic AS rate_abs_effect_diagnostic,
  countIf(included AND rate < -1) AS negative_rate_rows,
  countIf(included AND volume < 0) AS negative_volume_rows,
  countIf(included AND abs(rate) <= 1) AS stub_rows,
  sumIf(rate * volume, included AND abs(rate) <= 1) AS excluded_stub_amount_signed,
  sumIf(ui_cost, NOT included) AS excluded_rows_cost_diagnostic
FROM (
  SELECT *,
    lowerUTF8(ifNull(operation_type, '')) AS op_type,
    toFloat64(ifNull(order_operation_volume, 0)) AS volume,
    toFloat64(ifNull(cost_rate_of_operation, 0)) AS rate,
    toFloat64(ifNull(resource_consumption_operation, 0)) AS resource_qty,
    if(abs(rate) <= 1, 0, abs(rate) * volume) AS ui_cost,
    if(abs(rate) <= 1, 0, rate * volume) AS signed_rate_cost,
    (op_type IN ('procurement', 'production', 'movement', 'stock')
      AND (abs(volume) > 0.000000001 OR abs(resource_qty) > 0.000000001)) AS included
  FROM (
    SELECT order_id, order_operation_id, resource, update_date_time,
      demand_period, operation_type, product, location, loc_from, loc_to,
      transport_type, supplier, bom_num, order_operation_volume,
      cost_rate_of_operation, resource_consumption_operation,
      cost_of_demand, cost_per_unit_order, results_sale, revenue, total_margin
    FROM (
      SELECT order_id, order_operation_id, resource, update_date_time,
      demand_period, operation_type, product, location, loc_from, loc_to,
      transport_type, supplier, bom_num, order_operation_volume,
      cost_rate_of_operation, resource_consumption_operation,
      cost_of_demand, cost_per_unit_order, results_sale, revenue, total_margin, is_deleted
      FROM `data_public_4899`.`marking_demand`
      WHERE order_id = 1
      ORDER BY update_date_time DESC
      LIMIT 1 BY order_id, order_operation_id, resource
    )
    WHERE is_deleted = 0
  )
)

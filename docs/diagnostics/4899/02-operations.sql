SELECT
  demand_period, order_operation_id, op_type, product, location,
  loc_from, loc_to, transport_type, bom_num,
  groupUniqArray(20)(supplier) AS suppliers,
  count() AS resource_rows,
  groupUniqArray(100)(resource) AS resources,
  groupUniqArray(20)(rate) AS rates,
  min(volume) AS min_row_volume,
  max(volume) AS max_row_volume,
  sum(volume) AS resource_row_volume_sum_not_shipment,
  sum(ui_cost) AS step_cost,
  sum(signed_rate_cost) AS step_signed_rate_cost_diagnostic,
  step_cost - step_signed_rate_cost_diagnostic AS rate_abs_effect_diagnostic,
  min(ui_cost) AS min_resource_row_cost,
  max(ui_cost) AS max_resource_row_cost,
  sum(resource_qty) AS resource_consumption_sum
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
WHERE included
GROUP BY demand_period, order_operation_id, op_type, product, location,
  loc_from, loc_to, transport_type, bom_num
ORDER BY abs(step_cost) DESC

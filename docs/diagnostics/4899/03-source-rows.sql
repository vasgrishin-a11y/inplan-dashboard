SELECT *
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
ORDER BY abs(ui_cost) DESC, order_operation_id, resource

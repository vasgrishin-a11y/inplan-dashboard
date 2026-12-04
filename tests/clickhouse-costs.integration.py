"""Optional integration test. Receives actual generated frontend SQL on stdin.
Run via INPLAN_CHDB_PATH=<directory containing chdb> node --test tests/ch-sql.test.mjs.
No production database or network is used.
"""
import json
import sys
from pathlib import Path
from chdb import session

queries = json.load(sys.stdin)
s = session.Session()
s.query('CREATE DATABASE data_public_1')
strings = ['order_operation_id', 'resource', 'demand_product', 'demand_location',
           'demand_client', 'dmdstream', 'operation_type', 'location', 'product',
           'loc_from', 'loc_to', 'transport_type', 'supplier', 'bom_num']
numbers = ['demand_volume', 'results_sale', 'unsatisfied_demand', 'revenue',
           'cost_of_demand', 'total_margin', 'margin_per_unit', 'price', 'cost_per_unit_order',
           'order_operation_volume', 'cost_rate_of_operation', 'resource_consumption_operation']
cols = (['order_id UInt64', 'update_date_time DateTime64(3)', 'is_deleted UInt8',
         'demand_period UInt32', 'demand_demandtype UInt32', 'demand_demandtypepriority UInt32',
         'margin_per_hour Float64']
        + [f'`{c}` String' for c in strings]
        + [f'`{c}` Nullable(Decimal(24, 6))' for c in numbers])
s.query('CREATE TABLE data_public_1.marking_demand (' + ','.join(cols) + ') ENGINE=Memory')

def row(**kw):
    base = {**dict.fromkeys(strings, ''), **dict.fromkeys(numbers, 0),
            'order_id': 1, 'order_operation_id': 'A', 'resource': 'R1',
            'update_date_time': '2026-12-01 00:00:00.000', 'is_deleted': 0,
            'demand_period': 1, 'demand_volume': 100, 'results_sale': 100,
            'demand_demandtype': 1, 'demand_demandtypepriority': 1, 'margin_per_hour': 0,
            'operation_type': 'production', 'product': 'FG', 'demand_product': 'FG',
            'order_operation_volume': 100, 'cost_rate_of_operation': 100,
            'revenue': 800000000, 'cost_of_demand': 600000000, 'total_margin': 200000000}
    return {**base, **kw}

rows = [row(), row(order_operation_id='B', update_date_time='2026-12-02 00:00:00.000',
                   revenue=700000000, cost_of_demand=532700000, total_margin=167300000),
        row(order_operation_id='DELETED', update_date_time='2026-12-03 00:00:00.000'),
        row(order_operation_id='DELETED', update_date_time='2026-12-04 00:00:00.000', is_deleted=1),
        row(order_id=2, cost_of_demand=100, revenue=200, total_margin=100),
        row(order_id=2, order_operation_id='B', cost_of_demand=None, revenue=0, total_margin=0)]
s.query('INSERT INTO data_public_1.marking_demand FORMAT JSONEachRow\n' + '\n'.join(map(json.dumps, rows)))

def read(sql):
    return [json.loads(line) for line in str(s.query(sql, 'JSONEachRow')).splitlines()]

for order in [rows, list(reversed(rows))]:
    s.query('TRUNCATE TABLE data_public_1.marking_demand')
    s.query('INSERT INTO data_public_1.marking_demand FORMAT JSONEachRow\n' + '\n'.join(map(json.dumps, order)))
    detail = {int(r['id']): r for r in read(queries['detail'])}
    assert float(detail[1]['cost']) == 532700000, detail
    assert float(detail[1]['rev']) == 700000000, detail
    assert float(detail[1]['mar']) == 167300000, detail
    assert detail[2]['cost'] is None, detail  # no fallback to old non-NULL field
    assert float(detail[2]['rev']) == 0, detail
    assert int(detail[1]['financeVariants']) == 2, detail
    assert int(detail[2]['financeVariants']) == 2, detail
    totals = read(queries['aggregate'])[0]
    assert float(totals['cost']) == 532700000, totals
    assert float(totals['rev']) == 700000000, totals
    assert float(totals['mar']) == 167300000, totals
    assert int(totals['orderFinanceConflicts']) == 2, totals

# Prepared diagnostics must also be valid against a real ClickHouse engine.
s.query('CREATE DATABASE data_public_4899')
s.query('CREATE TABLE data_public_4899.marking_demand AS data_public_1.marking_demand ENGINE=Memory')
s.query('INSERT INTO data_public_4899.marking_demand SELECT * FROM data_public_1.marking_demand')
for file in (Path(__file__).resolve().parent.parent / 'docs/diagnostics/4899').glob('*.sql'):
    read(file.read_text())
print('ClickHouse: consistent snapshot, NULL, CDC, insertion-order independence and diagnostic SQL verified')

"""Execute actual frontend allocation SQL on synthetic physical-key CDC rows."""
import json
import sys
from decimal import Decimal
from chdb import session

queries = json.load(sys.stdin)
s = session.Session()
s.query('CREATE DATABASE Data_public_4899')
strings = ['mapper_run_id', 'order_operation_id', 'resource', 'operation_type',
           'product', 'location', 'loc_from', 'loc_to', 'transport_type', 'bom_num']
numbers = ['period', 'compound_cost', 'cost_of_allocated',
           'resource_consumption_operation', 'order_operation_volume',
           'cost_rate_of_operation', 'cost_of_demand']
cols = ['sys_id Int64', 'order_id UInt64', 'update_date_time DateTime64(6)', 'is_deleted UInt8']
cols += [f'{k} Nullable(String)' for k in strings]
cols += [f'{k} Nullable(Decimal(17,6))' for k in numbers]
s.query('CREATE TABLE Data_public_4899.marking_demand (' + ','.join(cols) +
        ') ENGINE=ReplacingMergeTree(update_date_time,is_deleted) ORDER BY sys_id')


def row(sid, **kwargs):
    result = {**dict.fromkeys(strings, ''), **dict.fromkeys(numbers, 0),
              'sys_id': sid, 'order_id': 1, 'update_date_time': '2026-11-26 13:04:50.788767',
              'is_deleted': 0, 'mapper_run_id': '2', 'order_operation_id': 'A',
              'resource': 'R1', 'operation_type': 'production', 'product': 'FG',
              'period': 10, 'order_operation_volume': 1, 'cost_rate_of_operation': -100,
              'cost_of_allocated': -120, 'cost_of_demand': -100, 'compound_cost': -100}
    return {**result, **kwargs}


def read(sql):
    return [json.loads(line) for line in str(s.query(sql, 'JSONEachRow')).splitlines()]


rows = [row(1), row(2, resource='R2'),  # repeated resource cost, charged once
        row(3, order_operation_id='B', operation_type='procurement', cost_of_allocated=20),
        row(4, mapper_run_id='1', update_date_time='2026-09-03 15:14:00.094922', cost_of_allocated=-900),
        row(5, order_operation_id='DELETED', cost_of_allocated=-1000),
        row(5, order_operation_id='DELETED', cost_of_allocated=-1000, is_deleted=1,
            update_date_time='2026-11-27 00:00:00.000000'),
        row(6, order_id=2, cost_of_allocated=0, cost_of_demand=-3),  # explicit unallocated
        row(7, order_id=3, cost_of_allocated=-1, cost_of_demand='-0.01'),
        row(8, order_id=3, order_operation_id='B', operation_type='procurement', cost_of_allocated=-1, cost_of_demand='-0.01'),
        row(9, order_id=3, order_operation_id='C', operation_type='movement', cost_of_allocated=-1, cost_of_demand='-0.01'),
        row(10, order_id=4, cost_of_allocated=-500000000, cost_of_demand='-532680723.10'),
        row(11, order_id=4, order_operation_id='B', operation_type='procurement',
            cost_of_allocated='-32681182.10', cost_of_demand='-532680723.10')]
for batch in [rows, list(reversed(rows))]:
    s.query('TRUNCATE TABLE Data_public_4899.marking_demand')
    s.query('INSERT INTO Data_public_4899.marking_demand FORMAT JSONEachRow\n' + '\n'.join(map(json.dumps, batch)))
    physical = read('SELECT * FROM ' + queries['source'])
    assert len(physical) == 9, physical
    assert all(r['mapper_run_id'] == '2' and r['sys_id'] != 5 for r in physical)
    amounts = {r['t']: Decimal(str(r['c'])) for r in read(queries['aggregate'])}
    assert amounts['production'] == Decimal('499999689.17'), amounts
    assert amounts['procurement'] == Decimal('32681133.94'), amounts
    assert amounts['other'] == Decimal('3'), amounts
    assert sum(amounts.values()) == Decimal('532680826.11'), amounts
print('ClickHouse allocation: exact cents, refunds, resource repeats, publication isolation, tombstones, insertion-order independence verified')

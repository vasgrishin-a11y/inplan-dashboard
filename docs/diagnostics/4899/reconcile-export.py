#!/usr/bin/env python3
"""Read-only Decimal audit of an exported marking_demand publication.

Usage: python3 reconcile-export.py INPUT.csv OUTPUT_DIRECTORY
No database access. Operation ordering and a zero closing balance are diagnostic
hypotheses, not an approved financial allocation rule.
"""
import argparse
import csv
import json
from collections import OrderedDict
from decimal import Decimal
from pathlib import Path

D = Decimal
KEY = ('order_id', 'order_operation_id', 'operation_type', 'product',
       'location', 'loc_from', 'loc_to', 'transport_type', 'bom_num',
       'period', 'compound_cost')


def audit(input_path, output_dir):
    with Path(input_path).open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    if not rows:
        raise ValueError('Empty export')
    rows.sort(key=lambda row: int(row['sys_id']))
    if len({row['sys_id'] for row in rows}) != len(rows):
        raise ValueError('Duplicate sys_id values')
    if len({(row['order_id'], row['mapper_run_id']) for row in rows}) != 1:
        raise ValueError('Expected exactly one order and mapper publication')
    costs = {D(row['cost_of_demand']) for row in rows}
    if len(costs) != 1:
        raise ValueError('Inconsistent order cost')
    groups, operations = OrderedDict(), OrderedDict()
    for row in rows:
        groups.setdefault(tuple(row[key] for key in KEY), []).append(row)
        operations.setdefault(row['order_operation_id'], []).append(row)
    if any(len({D(row['cost_of_allocated']) for row in group}) != 1
           for group in groups.values()):
        raise ValueError('Conflicting allocations within candidate group')

    differences, transitions = [], []
    blocks = list(operations.values())
    positions = {row['sys_id']: i for i, row in enumerate(rows)}
    for i, block in enumerate(blocks):
        if positions[block[-1]['sys_id']] - positions[block[0]['sys_id']] + 1 != len(block):
            raise ValueError('Operation path is not contiguous in sys_id order')
        if len({D(row['compound_cost']) for row in block}) != 1:
            raise ValueError('Multiple compound values for one operation path')
        unique = {tuple(row[key] for key in KEY): row for row in block}
        total = -sum((D(row['cost_of_allocated']) for row in unique.values()), D(0))
        last = -D(block[-1]['cost_of_allocated'])
        difference = total - last
        if difference:
            differences.append({
                'first_sys_id': block[0]['sys_id'], 'last_sys_id': block[-1]['sys_id'],
                'order_operation_id': block[0]['order_operation_id'],
                'grouped_magnitude': total, 'last_row_magnitude': last,
                'difference': difference,
            })
        closing = D(blocks[i + 1][0]['compound_cost']) if i + 1 < len(blocks) else D(0)
        delta = closing - D(block[0]['compound_cost'])
        transitions.append({
            'first_sys_id': block[0]['sys_id'], 'last_sys_id': block[-1]['sys_id'],
            'order_operation_id': block[0]['order_operation_id'],
            'terminal_zero_assumed': i + 1 == len(blocks),
            'compound_delta': delta, 'last_row_magnitude': last,
            'delta_minus_last': delta - last,
        })
    raw = -sum((D(row['cost_of_allocated']) for row in rows), D(0))
    grouped = -sum((D(group[0]['cost_of_allocated']) for group in groups.values()), D(0))
    last_sum = -sum((D(block[-1]['cost_of_allocated']) for block in blocks), D(0))
    target = -next(iter(costs))
    summary = {
        'rows': len(rows), 'first_sys_id': rows[0]['sys_id'], 'last_sys_id': rows[-1]['sys_id'],
        'candidate_groups': len(groups), 'repeated_candidate_groups': sum(len(g) > 1 for g in groups.values()),
        'operation_paths': len(blocks), 'raw_allocation_magnitude': raw,
        'grouped_allocation_magnitude': grouped, 'target_magnitude': target,
        'raw_minus_grouped': raw - grouped, 'grouped_minus_target': grouped - target,
        'last_per_operation_magnitude': last_sum, 'grouped_minus_last': grouped - last_sum,
        'last_minus_target': last_sum - target,
        'operation_blocks_with_nonzero_difference': len(differences),
        'exact_operation_transitions_including_terminal': sum(t['delta_minus_last'] == 0 for t in transitions),
        'positive_cent_transitions': sum(t['delta_minus_last'] == D('.01') for t in transitions),
        'negative_cent_transitions': sum(t['delta_minus_last'] == D('-.01') for t in transitions),
        'larger_transition_errors': sum(abs(t['delta_minus_last']) > D('.01') for t in transitions),
        'backward_compound_steps': sum(D(b['compound_cost']) < D(a['compound_cost']) for a, b in zip(rows, rows[1:])),
        'caveat': 'sys_id traversal and zero terminal balance are hypotheses; telescoping deltas are not independent financial proof.',
    }
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    (output / 'summary.json').write_text(json.dumps(summary, default=str, indent=2) + '\n', encoding='utf-8')
    for name, records in [('operation-differences', differences), ('operation-transitions', transitions)]:
        if records:
            with (output / f'{name}.csv').open('w', encoding='utf-8', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=list(records[0]))
                writer.writeheader()
                writer.writerows(records)
    print(json.dumps(summary, default=str, indent=2))
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input_csv')
    parser.add_argument('output_directory')
    args = parser.parse_args()
    audit(args.input_csv, args.output_directory)

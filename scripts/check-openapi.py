#!/usr/bin/env python3
"""Structural check of docs/openapi.yaml: parses, every $ref resolves, every operation has responses, every
route the Worker handles is documented (and vice versa), and every documented /rpc/<name> path has a matching
`create or replace function [public.]<name>(` in some db/migrations/*.sql file. Run: python3 scripts/check-openapi.py"""
import re, sys, yaml, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
spec = yaml.safe_load((root / 'docs/openapi.yaml').read_text())
errs = []
assert spec['openapi'].startswith('3.1'), 'not OpenAPI 3.1'
def walk(node, path='#'):
    if isinstance(node, dict):
        if '$ref' in node:
            ref = node['$ref']; cur = spec
            for part in ref.lstrip('#/').split('/'):
                if part not in cur: errs.append(f'unresolved {ref} at {path}'); break
                cur = cur[part]
        for k, v in node.items(): walk(v, f'{path}/{k}')
    elif isinstance(node, list):
        for i, v in enumerate(node): walk(v, f'{path}/{i}')
walk(spec)
methods = {'get', 'post', 'put', 'patch', 'delete', 'head'}
for p, item in spec['paths'].items():
    for m, op in item.items():
        if m in methods and not op.get('responses'): errs.append(f'{m.upper()} {p} has no responses')
worker = (root / 'apps/worker/src/index.ts').read_text()
edge = {p for p, i in spec['paths'].items() if 'servers' not in i}
code_routes = set(re.findall(r"'(/(?:api|webhooks)/[a-z]+)'", worker)) | {'/confirm'}
code_routes |= {'/go/{cycleId}', '/u/{token}', '/cal/{token}.ics'}
for r in sorted(code_routes - edge): errs.append(f'Worker route {r} missing from spec')
for r in sorted(edge - code_routes): errs.append(f'spec route {r} not handled by the Worker')
# documented RPCs must exist in SQL (scan ALL migration files, in case a later migration adds or replaces a function)
sql = '\n'.join(f.read_text() for f in sorted((root / 'db/migrations').glob('*.sql')))
defined = {m.lower() for m in re.findall(r'create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(', sql, re.I)}
rpcs = sorted(p[len('/rpc/'):] for p in spec['paths'] if p.startswith('/rpc/'))
for name in rpcs:
    if name.lower() not in defined: errs.append(f'documented RPC {name} has no create function in db/migrations')
if errs: print('\n'.join(errs)); sys.exit(1)
print(f'openapi ok: {len(rpcs)} RPCs found in SQL, {len(spec["paths"])} paths, {sum(1 for i in spec["paths"].values() for m in i if m in methods)} operations')

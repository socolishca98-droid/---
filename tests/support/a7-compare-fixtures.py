import os,subprocess,pathlib,json,hashlib,re
root=pathlib.Path(__file__).resolve().parents[2];base=pathlib.Path(os.environ.get('A7_BASELINE','/tmp/routing-baseline-2f8e'))
if not (base/'tests/routing-core.test.mjs').is_file():
 raise SystemExit('A7_BASELINE must point to a clean git archive of 2f8e6ee')
# The legacy kernel fixtures use deterministic synthetic distances; DB/SQL/network tests are never run.
names=['routing-core.test.mjs', 'routing-consolidated.test.mjs', 'routing-consolidated-calendar-audit.test.mjs', 'routing-consolidated-directed-audit.test.mjs', 'routing-consolidated-exchange.test.mjs', 'routing-chain-variants.test.mjs', 'routing-optimality.test.mjs', 'routing-random.test.mjs', 'routing-dst-audit.test.mjs', 'routing-intracity-audit.test.mjs', 'routing-large-pool-chain.test.mjs', 'routing-logic-integrity.test.mjs', 'routing-long-drive-audit.test.mjs', 'routing-preferred-consolidated-audit.test.mjs', 'routing-return-continuation.test.mjs', 'routing-return-destination.test.mjs', 'routing-return-economics-selection.test.mjs', 'routing-server-time-regression.test.mjs', 'routing-unconfirmed-rates.test.mjs', 'route-load-date-regression.test.mjs', 'automatic-chain-acceptance.test.mjs', 'availability-abc-economic-paths-13b.test.mjs', 'availability-abc-plan-13a.test.mjs', 'availability-isolated-load-matrix-13b.test.mjs', 'commercial-opportunities.test.mjs', 'discovery-abc-chain.test.mjs', 'preliminary-server-availability.test.mjs', 'preliminary-service-chain.test.mjs', 'preliminary-working-path.test.mjs', 'routing-adapter.test.mjs', 'routing-pickup-gate.test.mjs', 'routing-regions.test.mjs', 'routing-view.test.mjs', 'selected-ids-collisions-13a1.test.mjs']
env=os.environ.copy()
for k in list(env):
 if 'DATABASE_URL' in k or k.startswith('OSRM_') or k.startswith('ROUTE_') or k.startswith('ATI_BOARDS_'):env.pop(k,None)
env.update(TZ='UTC',NODE_NO_WARNINGS='1',OSRM_PUBLIC='off',NODE_OPTIONS=f'--import={root}/tests/support/node-typescript-offline-111.mjs --import={root}/tests/support/a7-trace-loader.mjs')
out=[]
for name in names:
 for label,repo in [('baseline',base),('current',root)]:
  if not (repo/'tests'/name).exists():continue
  try:
   r=subprocess.run(['node','--test','tests/'+name],cwd=repo,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=240)
   for line in r.stdout.splitlines():
    marker='A7TRACE '
    if marker in line:
     try:
      d=json.loads(line.split(marker,1)[1]);key=hashlib.sha256(json.dumps(d['input'],sort_keys=True,separators=(',',':')).encode()).hexdigest()
      out.append({'test':name,'version':label,'inputHash':key,'best':d['best'],'recommended':d['recommended'],'orders':len(d['input']['orders'])})
     except (ValueError,KeyError):pass
   print(name,label,'exit',r.returncode,'traces',sum(x['test']==name and x['version']==label for x in out),flush=True)
  except subprocess.TimeoutExpired:print(name,label,'timeout',flush=True)
  (root/'artifacts').mkdir(exist_ok=True)
  (root/'artifacts/a7-traces.json').write_text(json.dumps(out,indent=2))

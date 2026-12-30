"""Offline C2PA diagnostics. Do not alter source files or contact external services."""
import hashlib
import io
import json
import sys
import textwrap
from pathlib import Path
from importlib.metadata import version
import c2pa

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'design/food/sources'
REF=ROOT/'design/pages/D-01-菜谱详情.png'
LISTS={'manifest':('C2PA-TRUST-LIST.json','cd9de061030fc9d068945962086373c3bda2fca07b87810e8b62bb47aaf75e0f'),
       'tsa':('C2PA-TSA-TRUST-LIST.json','da2d5980422c6f2df3390ac5f37056ab83bde5ec26f5e885ac2d393e716adfd4')}


def anchors(kind):
    file,digest=LISTS[kind]
    data=(ROOT/'docs/evidence'/file).read_bytes()
    if hashlib.sha256(data).hexdigest()!=digest:
        raise ValueError('信任列表不是已核对的快照')
    entities=json.loads(data)['LoTE']['TrustedEntitiesList']
    values=[]
    for entity in entities:
        for service in entity['TrustedEntityServices']:
            info=service['ServiceInformation']
            if info['ServiceStatus']!='http://c2pa.org/conformance/trust-list/trusted':
                continue
            for cert in info['ServiceDigitalIdentity']['X509Certificates']:
                values.append('-----BEGIN CERTIFICATE-----\n'+textwrap.fill(cert['val'],64)+'\n-----END CERTIFICATE-----\n')
    return {'trust_kind':kind,'trust_uri':'https://c2pa.org','trust_anchors':''.join(values)}


def check(file,context):
    if not file.is_file() or file.is_symlink() or file.resolve()!=file:
        return {'state':'missing'}
    data=file.read_bytes()
    digest=hashlib.sha256(data).hexdigest()
    try:
        with c2pa.Reader('image/png',io.BytesIO(data),context=context) as reader:
            active=reader.get_active_manifest()
            sig=active.get('signature_info',{})
            v=reader.get_validation_results()['activeManifest']
            codes={k:sorted(set(x['code'] for x in entries)) for k,entries in v.items()}
            created=[a for item in active.get('assertions',[]) for a in item.get('data',{}).get('actions',[])
                     if a.get('action')=='c2pa.created']
            return dict(hash=digest,state=reader.get_validation_state(),codes=codes,
                        signer=sig.get('common_name'),issuer=sig.get('issuer'),time=sig.get('time'),
                        ai=any(a.get('digitalSourceType','').endswith('/trainedAlgorithmicMedia') for a in created),
                        agents=[a.get('softwareAgent') for a in created])
    except Exception:
        return dict(hash=digest,state='unverified')


def main():
    folder=Path(sys.argv[1]).resolve()
    if folder.parent!=(ROOT/'output/商用核查').resolve() or not (folder/'report.json').is_file():
        raise ValueError('请指定本次输出目录')
    files=[SOURCE/(s+'.png') for s in ['bowls','plates','noodles','morning','family']+['fast-'+str(i) for i in range(1,6)]]
    settings=c2pa.Settings.from_dict({'trust':{'anchors':[anchors(k) for k in LISTS]},
                                     'verify':{'verify_after_reading':True,'verify_trust':True,
                                               'remote_manifest_fetch':False,'ocsp_fetch':False}})
    context=c2pa.Context(settings)
    results={f.name:check(f,context) for f in files+[REF]}
    report=json.loads((folder/'report.json').read_text(encoding='utf8'))
    for name,entry in results.items():
        if entry.get('hash','')!=report['sources'].get(name,''):
            raise ValueError('文件已变化，请重新生成目录')
    with (folder/'C2PA.json').open('x',encoding='utf8') as out:
        json.dump(dict(version=version('c2pa-python'),lists=LISTS,ocspFetch=False,files=results),out,indent=2,ensure_ascii=False)
    for name,r in results.items():
        ok=r.get('codes',{}).get('success',[])
        print(name,r['state'],r.get('signer'),r.get('ai'),'claimSignature.validated' in ok,
              'assertion.dataHash.match' in ok,r.get('codes',{}).get('failure',[]))


if __name__=='__main__':
    main()

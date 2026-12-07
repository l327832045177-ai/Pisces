"""Project-bound rule selection, evidence validation and existing workbook adapters."""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path

from .assessment import MissingInput, base_report, evaluate
from .assessment_catalog import INDICATORS, LABELS, RULE_VERSION, SOURCES, SYSTEMS, catalog
from .model import Locator, Result, Status, sha256_file

INPUT_PATH = Path("01_项目输入/00_项目公共资料/评价输入.json")


def read_json(path):
    if path.stat().st_size>8*1024*1024: raise MissingInput(f"评价配置过大：{path.name}")
    def reject_constant(value): raise MissingInput(f"JSON不接受{value}")
    def unique(pairs):
        result={}
        for key,value in pairs:
            if key in result: raise MissingInput(f"JSON含重复字段：{key}")
            result[key]=value
        return result
    value=json.loads(path.read_text(encoding="utf-8-sig"),parse_constant=reject_constant,object_pairs_hook=unique)
    if not isinstance(value,dict): raise MissingInput(f"{path.name}必须是JSON对象")
    return value


def selection(root):
    path=Path(root)/".pisces-ecology.json"
    data=read_json(path).get("assessment") if path.exists() else None
    if data is None: return None
    if not isinstance(data,dict) or data.get("version")!=1:
        raise MissingInput("不支持的项目评价配置版本")
    values=data.get("ecosystems")
    if not isinstance(values,list) or any(not isinstance(x,str) or x not in SYSTEMS for x in values) or len(set(values))!=len(values):
        raise MissingInput("生态系统选择包含未知类型或重复值")
    if type(data.get("composite")) is not bool or not values and not data["composite"]:
        raise MissingInput("至少选择一个生态系统或项目综合成效")
    return data


def initialize(root):
    """Create editable blank inputs once; never overwrite existing project decisions."""
    root=Path(root); selected=selection(root)
    if selected is None: raise MissingInput("项目尚未选择生态系统")
    common=root/INPUT_PATH.parent; common.mkdir(parents=True,exist_ok=True)
    path=root/INPUT_PATH
    if not path.exists():
        systems={}
        for key in selected["ecosystems"]:
            value={"comparability":{"confirmed":False,"reviewer":"","basis":""},"indicators":{}}
            if key in ("tidal_flat","bay","estuary"):
                value.update(measures=[],weights={},weight_review={"reviewer":"","basis":""},score_policy={"method":"","reviewer":"","basis":""},interpretations={})
            if key=="seagrass": value["scope"]="vegetation"
            systems[key]=value
        if selected["composite"]:
            systems["composite"]={"ecological":{},"service":{},"economic_surveys":[],"social_surveys":[],"evidence":[]}
        path.write_text(json.dumps({"schemaVersion":1,"systems":systems},ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    directory=common/"评价规则说明"; directory.mkdir(exist_ok=True)
    for key in selected["ecosystems"]+(["composite"] if selected["composite"] else []):
        destination=directory/f"{LABELS[key]}_规则与资料要求.json"
        if not destination.exists(): destination.write_text(json.dumps(catalog(key),ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    guide=common/"评价输入说明.md"
    if not guide.exists(): guide.write_text(
        "# 评价输入\n\n生态系统选择保存在项目根目录 .pisces-ecology.json。计算数据保存在本目录 评价输入.json。\n\n"
        "导入标准报表后，海草床盖度/密度、红树林面积/群落及栽植批次等已映射指标可自动读取；其他指标由原始资料提取后写入评价输入。"
        "每个指标必须附 evidence（相对项目根目录的 file、sheet、cells）。百分数用25表示25%，数值不得用字符串或缺测符号代替。\n\n"
        "具体指标编号、计算方法、评分区间、措施及所需字段见 评价规则说明。跨期比较须在comparability记录confirmed、reviewer、basis。"
        "三级指标不能因缺测删除；二级权重由项目确定，在weights填写，weight_review记录确认人和依据。"
        "定性指标须填写category、score、reviewer、basis及evidence，分数须在对应档位内。\n\n"
        "标准疑义在interpretations记录相应编号的reviewer和basis。草稿规则只输出试算，确认项目口径并不会把草稿变成正式标准。"
        "海草床恢复率、红树林目标实现率不能直接当作总则100分生态得分。项目综合成效需完整效益资料及可追溯生态得分。\n",
        encoding="utf8")
    return {"input":str(path),"selection":selected}


def validate_evidence(root, value, hashes):
    """Validate file references recursively; a valid link does not certify its measurements."""
    if isinstance(value,dict):
        if "evidence" in value:
            evidence=value["evidence"]
            if not isinstance(evidence,list): raise MissingInput("evidence必须是数组")
            for item in evidence:
                if not isinstance(item,dict) or not isinstance(item.get("file"),str): raise MissingInput("每条evidence必须包含file")
                relative=Path(item["file"])
                target=(root/relative).resolve()
                if relative.is_absolute() or not target.is_relative_to(root.resolve()) or not target.is_file():
                    raise MissingInput(f"证据文件不存在或超出项目范围：{item['file']}")
                if not item.get("sheet") and not item.get("cells") and not item.get("location"):
                    raise MissingInput(f"证据缺少页码、工作表、单元格或行号定位：{item['file']}")
                if item.get("cells") is not None and (not isinstance(item["cells"],list) or not all(isinstance(c,str) for c in item['cells'])):
                    raise MissingInput("evidence.cells必须为字符串数组")
                if str(target) not in hashes: hashes[str(target)]=sha256_file(target)
                digest=hashes[str(target)]
                if item.get("sha256") and item["sha256"]!=digest: raise MissingInput(f"证据文件内容已变化：{item['file']}")
                item["sha256"]=digest
        for key,item in value.items():
            if key!="evidence": validate_evidence(root,item,hashes)
    elif isinstance(value,list):
        for item in value: validate_evidence(root,item,hashes)


def evidence_of(locators):
    return [{"file":e.file,"sheet":e.sheet,"cells":list(e.cells),"sha256":e.sha256,"location":e.note} for e in locators]


def attach_target(item, ctx, name):
    target=ctx.target(name)
    if target:
        path=ctx.root/'01_项目输入/00_项目公共资料/项目目标.csv'
        item.update(target=target.value,target_basis=target.basis,direction=target.signed_direction)
        item['evidence'].append(dict(file=str(path.relative_to(ctx.root)).replace('\\','/'),location='指标行：'+name,sha256=sha256_file(path)))


def workbook_inputs(system, data, ctx, dataset, aggs):
    """Use declared source columns only. Explicit project inputs take precedence."""
    data=copy.deepcopy(data); rows=data.setdefault("indicators",{})
    campaigns=sorted(ctx.campaigns)
    if not campaigns: return data
    baseline=data.get("baselineCampaign",campaigns[0]); current=data.get("assessmentCampaign",campaigns[-1])
    if baseline not in ctx.campaigns or current not in ctx.campaigns: raise MissingInput("指定的本底或评价期次不存在")
    mapping={
        "seagrass":{"coverage":("seagrass.coverage","%","修复区海草平均盖度"),"shoot_density":("seagrass.shoot_density","株/m2","海草茎枝密度")},
        "mangrove":{"density":("mangrove.total_density","株/hm2","红树林植株密度")},
    }.get(system,{})
    zone="SR"
    for key,(indicator,unit,target_name) in mapping.items():
        if key in rows: continue
        by=aggs.get(indicator,{})
        def agg(c,z): return by.get(c,{}).get(z)
        a=agg(current,zone); b=agg(baseline,zone)
        if a is None or a.value is None: continue
        evidence=list(a.evidence)+(list(b.evidence) if b else [])
        item={"current":a.value,"unit":unit}
        if b and b.value is not None: item['baseline']=b.value
        for field,c in (("control_current",current),("control_baseline",baseline)):
            value=agg(c,"SC")
            if value and value.value is not None:
                item[field]=value.value; evidence+=list(value.evidence)
        target=ctx.target(target_name)
        if target:
            item.update(target=target.value,target_basis=target.basis,direction=target.signed_direction)
            path=ctx.root/"01_项目输入/00_项目公共资料/项目目标.csv"
            evidence.append(Locator(str(path.relative_to(ctx.root)).replace('\\','/'),sha256_file(path),"项目目标",(target_name,)))
        item['evidence']=evidence_of(evidence); rows[key]=item
    if system=="mangrove":
        files=[f for f in dataset.files if f['standard_id']==188 and 'header_total_area' in f]
        by={f['campaign']:f for f in files}
        if 'area' not in rows and current in by:
            item={"current":by[current]['header_total_area'],"unit":"hm2","evidence":[]}
            if baseline in by: item['baseline']=by[baseline]['header_total_area']
            for c in {baseline,current}:
                if c in by: item['evidence'].append(dict(file=by[c]['file'],sheet=by[c]['sheet'],cells=['B4'],sha256=by[c]['sha256']))
            attach_target(item,ctx,"红树林覆盖面积")
            rows['area']=item
        filled=[c for c in campaigns if ctx.planting(c,"首批")]
        for key,c,name in [("survival",filled[0] if filled else None,"首批栽植标记群体成活率"),
                           ("preservation",filled[-1] if filled else None,"首批栽植标记群体保存率")]:
            if key in rows or c is None: continue
            batches=ctx.planting(c,"首批"); total=sum(b.marked_count for b in batches)
            if total<=0: continue
            path=ctx.root/"01_项目输入"/ctx.campaign_dirs[c]/"栽植批次复查.csv"
            item={"current":sum(b.survived for b in batches)/total*100,"unit":"%",
                  "evidence":[dict(file=str(path.relative_to(ctx.root)).replace('\\','/'),sheet="首批",cells=[b.station for b in batches],sha256=sha256_file(path))]}
            attach_target(item,ctx,name)
            rows[key]=item
    return data


def evaluate_project(root, ctx, dataset, aggs, qc, only=None):
    root=Path(root); chosen=selection(root)
    if chosen is None:
        inferred=[]
        if any(k.startswith('seagrass.') for k in aggs): inferred.append('seagrass')
        if any(k.startswith('mangrove.') for k in aggs): inferred.append('mangrove')
        chosen={"version":1,"ecosystems":inferred,"composite":False}
    enabled=chosen['ecosystems']+(['composite'] if chosen['composite'] else [])
    if only and only not in enabled: raise MissingInput(f"当前项目未启用{LABELS[only]}；请先在工作台配置评价类型")
    path=root/INPUT_PATH
    payload=read_json(path) if path.exists() else {"schemaVersion":1,"systems":{}}
    if payload.get('schemaVersion')!=1 or not isinstance(payload.get('systems'),dict): raise MissingInput("评价输入版本或systems字段无效")
    unknown=set(payload['systems'])-set(LABELS)
    if unknown: raise MissingInput("评价输入包含未知系统："+','.join(sorted(unknown)))
    reports={}; hashes={}
    for key in enabled:
        data=payload['systems'].get(key,{})
        if not isinstance(data,dict): raise MissingInput(f"{LABELS[key]}输入必须为对象")
        try:
            if not isinstance(data.get('indicators',{}),dict): raise MissingInput('indicators须为对象')
            data=workbook_inputs(key,data,ctx,dataset,aggs)
            validate_evidence(root,data,hashes)
            report=evaluate(key,data,reports)
        except (MissingInput,ValueError,TypeError,KeyError) as error:
            report=base_report(key)
            report['gaps'].append(str(error))
        if qc.get('blocking'):
            report.update(score=None,grade=None,status="REFUSED")
            report['gaps'].append("监测数据质检存在阻断错误，须先修复")
            for result in report['results']:
                result.update(status="REFUSED",grade=None,score=None,reason="质检存在阻断错误")
        source=Path(__file__).resolve().parents[2]/"参考材料"/SOURCES[key][1]
        report['sourceSha256']=sha256_file(source) if source.exists() else None
        report['inputSha256']=sha256_file(path) if path.exists() else None
        reports[key]=report
    return {only:reports[only]} if only else reports


def as_results(reports):
    result={}
    for system,report in reports.items():
        for row in report['results']:
            evidence=tuple(Locator(e['file'],e.get('sha256',''),e.get('sheet',''),tuple(e.get('cells',[])),e.get('location','')) for e in row.get('evidence',[]))
            value=row.get('value'); unit=row.get('unit','')
            if value is None and row.get('score') is not None: value,unit=row['score'],'分'
            reason=row.get('reason')
            if row.get('score') is not None and row.get('value') is not None:
                reason=(reason+'；' if reason else '')+f"指标评分 {row['score']:.4g} 分"
            r=Result(result_id=row['id'],indicator=system+'.'+row['id'].split('.',1)[-1],label=row['label'],
                value=value,unit=unit,status=Status(row['status']),grade=row.get('grade'),reason=reason,
                clause=report['standard']+' '+row.get('clause',''),formula=row.get('formula',''),
                inputs={"规则版本":RULE_VERSION,"评分":row.get('score'),"权重":row.get('weight'),"状态变化":row.get('change'),"参数":row.get('inputs',{}),"标准SHA256":report.get('sourceSha256')},
                evidence=evidence,warnings=tuple(row.get('warnings',[])+report['warnings']))
            result[r.result_id]=r
        if report['score'] is not None or report['gaps']:
            rid=system+'.summary'
            result[rid]=Result(result_id=rid,indicator=system+'.summary',label=LABELS[system]+("生态类得分（草稿试算）" if system in ('tidal_flat','bay','estuary') else "评价汇总"),
                value=report['score'],unit="分" if report['score'] is not None else "",status=Status(report['status']),
                grade=report['grade'],reason='；'.join(report['gaps']) or None,clause=report['standard'],
                warnings=tuple(report['warnings']),inputs={"规则版本":RULE_VERSION,"正式结论":False})
    return result


if __name__ == '__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('--initialize',required=True)
    args=parser.parse_args()
    print(json.dumps(initialize(Path(args.initialize)),ensure_ascii=False))

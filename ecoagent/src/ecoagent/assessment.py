"""Deterministic, ecosystem-specific evaluation. No model-generated weights or scores."""
from __future__ import annotations

import math
from statistics import mean

from .assessment_catalog import (CATEGORIES, GROUPS, INDICATORS, LABELS, MEASURES,
                                 QUESTIONS, RULE_VERSION, SOURCES, catalog)
from .rules import grade_seagrass, grade_target_attainment


class MissingInput(ValueError):
    """A measurement, source, or project decision needed by a rule is absent."""


def number(value, name="数值", minimum=None, maximum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise MissingInput(f"{name}必须为有限数值（缺测、检出限和布尔值不能当作数值）")
    if minimum is not None and value < minimum or maximum is not None and value > maximum:
        raise MissingInput(f"{name}超出允许范围 [{minimum}, {maximum}]")
    return float(value)


def n(row, key, minimum=None, maximum=None):
    return number(row.get(key), key, minimum, maximum)


def positive(row, key):
    value = n(row, key, 0)
    if value == 0:
        raise MissingInput(f"{key}为零，公式分母无定义")
    return value


def vector(row, key, minimum=None, maximum=None):
    values = row.get(key)
    if not isinstance(values, list) or not values:
        raise MissingInput(f"缺少非空数组 {key}")
    return [number(v, key, minimum, maximum) for v in values]


def documented(row):
    if not isinstance(row, dict):
        raise MissingInput("指标输入必须为对象")
    if not row.get("evidence"):
        raise MissingInput("缺少原始资料定位 evidence")


def reviewed(row):
    if not isinstance(row, dict) or not row.get("reviewer") or not row.get("basis"):
        raise MissingInput("缺少项目确认人 reviewer 或确认依据 basis")


def confirmation(data, code):
    value = data.get("interpretations", {}).get(code)
    reviewed(value)
    return value


def comparable(data):
    item = data.get("comparability", {})
    reviewed(item)
    if item.get("confirmed") is not True:
        raise MissingInput("尚未确认期次、范围、单位、方法及季节可比性")


def calculate(method, row):
    """Return a value and its actual formula; all percentage inputs use 25 for 25%."""
    if method in ("change", "reduction"):
        base, current = positive(row,"baseline"), n(row,"current",0)
        sign = 1 if method == "change" else -1
        return sign*(current-base)/base*100, ("(现值−本底)/本底×100%" if sign==1 else "(前测值−后测值)/前测值×100%")
    if method == "ratio":
        num, den = n(row,"numerator",0), positive(row,"denominator")
        if num > den:
            raise MissingInput("分子不得大于分母；检查复发/清除面积或存活/初植株数")
        return num/den*100, "分子/分母×100%"
    if method in ("measured", "target"):
        return n(row,"current"), "按已定位的监测记录读取"
    if method == "mean_percent":
        return mean(vector(row,"values",0,100)), "Σ百分数监测值/n（25表示25%，不再乘100）"
    if method == "mean_difference":
        return mean(vector(row,"current_values",0,100))-mean(vector(row,"baseline_values",0,100)), "修复后平均含量百分数−修复前平均含量百分数"
    if method == "pass_change":
        if not row.get("criterion"):
            raise MissingInput("缺少达标判定标准及类别 criterion")
        bt, ct = positive(row,"baseline_total"), positive(row,"current_total")
        bp, cp = n(row,"baseline_pass",0,bt), n(row,"current_pass",0,ct)
        if any(v != int(v) for v in (bt,ct,bp,cp)):
            raise MissingInput("达标站数和总站数必须为整数")
        return (cp/ct-bp/bt)*100, "(修复后达标站数/总站数−修复前达标站数/总站数)×100%"
    if method == "shannon":
        counts = vector(row,"counts",0)
        if any(v != int(v) for v in counts) or sum(counts)==0:
            raise MissingInput("物种个体数必须为非负整数且总个体数大于零")
        total=sum(counts)
        return -sum(c/total*math.log(c/total) for c in counts if c), "H′=−Σ(Pi×lnPi)（按三份参考稿采用自然对数）"
    if method == "species_change":
        rows=row.get("species",[])
        if not isinstance(rows,list) or not 1<=len(rows)<=3:
            raise MissingInput("保护物种须逐种提供本底及现值，数量为1至3种；更多物种需专门方案")
        names=[s.get("name") for s in rows if isinstance(s,dict)]
        if len(names)!=len(rows) or not all(names) or len(set(names))!=len(names):
            raise MissingInput("保护物种必须有互不重复的名称")
        return mean(calculate("change",s)[0] for s in rows), "先逐物种计算(现值−本底)/本底×100%，再等权平均"
    if method == "pollutant_reduction":
        pairs=row.get("pairs",[])
        if not isinstance(pairs,list) or not pairs:
            raise MissingInput("缺少逐站修复前后新污染物含量")
        return mean((n(p,"baseline",0)-positive(p,"current"))/p["current"] for p in pairs)*100, "mean[(修复前含量−修复后含量)/修复后含量]×100%（按提供的草稿）"
    if method == "carbon":
        keys={"biomass","soil","deadwood","litter"}
        before,after=row.get("baseline_components",{}),row.get("current_components",{})
        if set(before)!=keys or set(after)!=keys:
            raise MissingInput("碳储量须包含生物质、土壤、死木、凋落物四库，不能用单一碳库代替总储量")
        return (sum(number(v,"碳储量",0) for v in after.values())-sum(number(v,"碳储量",0) for v in before.values()))/positive(row,"years"), "(末期四库碳储量合计−本底四库碳储量合计)/间隔年数"
    raise MissingInput(f"不支持的计算方法：{method}")


def interpolate(value, bands):
    """Interpolate within the matching printed interval, preserving open endpoints."""
    for low,high,include_low,include_high,a,b in bands:
        if (value>low or include_low and value==low) and (value<high or include_high and value==high):
            return a+(b-a)*(value-low)/(high-low)
    raise MissingInput(f"指标值 {value:g} 不在原文评分区间内，需专业核定；未自动截断或外推")


def row_result(system, spec, row, data):
    result={"id":f"{system}.{spec['id']}","label":spec["label"],"value":None,"unit":spec["unit"],
            "score":None,"grade":None,"status":"REFUSED","reason":None,"formula":"",
            "clause":spec["clause"],"evidence":row.get("evidence",[]) if isinstance(row,dict) else [],
            "inputs":row,"warnings":[]}
    try:
        documented(row)
        if spec.get("question"):
            confirmation(data,spec["question"])
            result["warnings"].append(QUESTIONS[spec["question"]])
        if spec["method"]=="category":
            band=spec["categories"].get(row.get("category"))
            if band is None: raise MissingInput("category不在标准列出的定性类别中")
            reviewed(row)
            result["score"]=n(row,"score",*CATEGORIES[band])
            result["formula"]="专家在原文对应档位内评分，保留签名与依据"
        else:
            result["value"],result["formula"]=calculate(spec["method"],row)
            if spec.get("bands"):
                interpolated=interpolate(result['value'],spec['bands'])
                band=next(b for b in spec['bands'] if (result['value']>b[0] or b[2] and result['value']==b[0]) and (result['value']<b[1] or b[3] and result['value']==b[1]))
                result['scoreRange']=sorted(band[4:6])
                if 'score' in row:
                    reviewed(row)
                    result['score']=n(row,'score',*result['scoreRange'])
                else:
                    policy=data.get('score_policy',{})
                    reviewed(policy)
                    if policy.get('method')!='linear_in_band': raise MissingInput('原表只规定分档，精确评分需逐项审核分数或确认linear_in_band区间插值口径')
                    result['score']=interpolated
                    result['warnings'].append('精确分值按项目确认的档内线性插值口径生成；原表给出的是分档区间。')
        result["status"]="OK"
    except (MissingInput,TypeError,KeyError) as error:
        result["reason"]=str(error)
        result["status"]="PARTIAL" if result["value"] is not None else "REFUSED"
    return result


def base_report(system):
    return {**catalog(system),"results":[],"score":None,"grade":None,"status":"REFUSED",
            "gaps":[],"warnings":[],"formal":False}


def evaluate_scored(system, data):
    report=base_report(system)
    weights=data.get("weights",{})
    indicators=data.get("indicators",{})
    selected=set(weights) if weights else {s["group"] for s in INDICATORS[system] if s["id"] in indicators}
    if not selected: selected=set(GROUPS[system])
    exclusions=data.get("exclusions",{})
    specs=[s for s in INDICATORS[system] if s["group"] in selected]
    active=[]
    for spec in specs:
        if spec["id"] in exclusions:
            exclusion=exclusions[spec["id"]]
            try:
                reviewed(exclusion); documented(exclusion)
                if not spec.get("optional_basis"): raise MissingInput("原文没有该项可直接剔除的适用性条款")
                report["warnings"].append(f"{spec['label']}按适用性排除：{exclusion['basis']}")
                continue
            except (MissingInput,TypeError) as error: report["gaps"].append(f"{spec['label']}排除无效：{error}")
        active.append(spec)
        report["results"].append(row_result(system,spec,indicators.get(spec["id"],{}),data))
    try:
        comparable(data)
        reviewed(data.get("weight_review"))
        if system=="estuary": confirmation(data,"Q-EST-GROUP")
        measures=data.get("measures",[])
        if not measures or any(m not in MEASURES[system] for m in measures):
            raise MissingInput("须从附录A措施清单选择项目措施 measures")
        required=set().union(*(MEASURES[system][m] for m in measures))
        if not required.issubset(weights): raise MissingInput("遗漏附录A必选二级指标："+"、".join(sorted(required-set(weights))))
        if not weights or set(weights)-set(GROUPS[system]): raise MissingInput("weights必须使用目录中的二级指标编号")
        checked={g:number(w,"二级权重",0,1) for g,w in weights.items()}
        if any(w<=0 for w in checked.values()) or not math.isclose(sum(checked.values()),1,abs_tol=1e-8):
            raise MissingInput("所选二级指标权重必须大于零且总和为1")
        avg=1/len(checked)
        if any(w+1e-9<avg if g in required else w-1e-9>avg for g,w in checked.items()):
            raise MissingInput("必选二级权重不得低于平均值，可选二级权重不得高于平均值")
        if system=="tidal_flat":
            level1={"生境" if g in {"space","sediment"} else "生物资源" if g in {"benthos","birds","invasion"} else "典型生态系统" for g in checked}
            if len(level1)<2: raise MissingInput("滩涂一级指标不得少于2项")
        if report["gaps"]: raise MissingInput("存在不合规指标排除")
        if any(r["score"] is None for r in report["results"]): raise MissingInput("所选指标资料或评分不完整，不对其余项重新分配权重")
        value=0
        for group,w in checked.items():
            indices=[i for i,s in enumerate(active) if s["group"]==group]
            if not indices: raise MissingInput(f"二级指标 {group} 没有可用三级指标")
            for i in indices: report["results"][i]["weight"]=w/len(indices)
            value+=w*mean(report["results"][i]["score"] for i in indices)
        report["score"]=value
    except (MissingInput,TypeError,KeyError) as error: report["gaps"].append(str(error))
    report["gaps"] += [f"{r['label']}：{r['reason']}" for r in report["results"] if r["reason"]]
    report["status"]="OK" if report["score"] is not None else "PARTIAL" if any(r["value"] is not None or r["score"] is not None for r in report["results"]) else "REFUSED"
    report["warnings"].append("使用用户提供的草稿评分表试算；得分不是项目综合成效等级。")
    return report


def environment_points(key, value):
    if key=="do": return 25 if value>6 else 15 if value>5 else 5
    high,mid,full={"ss":(10,50,25),"din":(.2,.3,25),"phosphate":(.015,.030,25),"organic_carbon":(2,3,50),"sulfide":(300,500,50)}[key]
    return full if value<=high else full*.6 if value<=mid else full*.2


def evaluate_seagrass(data):
    report=base_report("seagrass")
    rows=data.get("indicators",{})
    rates={}; repairs={}
    scope=data.get('scope','ecosystem')
    if scope not in ('vegetation','ecosystem','establishment'): raise MissingInput('海草床scope须为vegetation、ecosystem或establishment')
    if scope=='establishment': return evaluate_establishment(data)
    report['scope']=scope
    for spec in INDICATORS["seagrass"]:
        if scope=='vegetation' and spec['group']!='vegetation': continue
        row=rows.get(spec["id"],{})
        item=row_result("seagrass",dict(spec,method="measured"),row,data)
        try:
            documented(row)
            value=n(row,"current",0)
            if row.get("unit")!=spec["unit"]: raise MissingInput(f"单位必须为 {spec['unit']}")
            if spec["id"]=="coverage" and value>100: raise MissingInput("盖度必须在0至100%之间")
            if row.get("target") is not None:
                if not row.get("target_basis"): raise MissingInput("缺少目标值依据 target_basis")
                rate=value/positive(row,"target")*100
                item.update(value=rate,unit="%",formula="R=V/Vr×100%",status="OK",reason=None)
            elif spec["id"] in {"do","ss","din","phosphate","organic_carbon","sulfide"}:
                points=environment_points(spec["id"],value)
                rate=points/spec["maximum"]*100
                item.update(value=rate,unit="%",formula="表5赋分/表4该项满分×100%",status="OK",reason=None)
                item["warnings"].append("无目标值，采用表5环境赋分；DO=5归Ⅲ，其余重叠端点归数值较低区间。")
            else:
                raise MissingInput("缺少目标值，保留监测值和前后变化，不能冒充完整恢复率")
            item["grade"]=" ".join(grade_seagrass(rate)[:2]); rates[spec["id"]]=rate
            item["label"]+="恢复率" if row.get("target") is not None else "环境赋分折算比例"
            if spec["group"]=="vegetation":
                try:
                    base=n(row,"baseline",0); control=positive(row,"control_baseline")
                    target=positive(row,"target")
                    if target==base: raise MissingInput("目标值等于本底值，修复率分母为零")
                    repair=(value-base*n(row,"control_current",0)/control)/(target-base)*100
                    repairs[spec["id"]]=repair
                    report["results"].append(dict(item,id=item["id"]+".restoration",label=spec["label"]+"修复率",value=repair,
                        grade=" ".join(grade_seagrass(repair)[:2]),clause="7.3.4 公式(4)",formula="[V−Vo×(Vc/Vco)]/(Vr−Vo)×100%"))
                except MissingInput as error:
                    report["gaps"].append(f"{spec['label']}修复率：{error}")
        except MissingInput as error:
            item.update(status="PARTIAL" if item["value"] is not None else "REFUSED",reason=str(error),grade=None)
        report["results"].append(item)
    for code,label,keys,weights,source in [
        ("vegetation_recovery","海草植被恢复率评估指数",[s['id'] for s in INDICATORS['seagrass'][:3]],[100]*3,rates),
        ("ecosystem_recovery","海草床综合恢复率评估指数",[s['id'] for s in INDICATORS['seagrass']],[s['maximum'] for s in INDICATORS['seagrass']],rates),
        ("vegetation_restoration","海草植被修复率评估指数",[s['id'] for s in INDICATORS['seagrass'][:3]],[100]*3,repairs)]:
        if scope=='vegetation' and code=='ecosystem_recovery': continue
        missing=[k for k in keys if k not in source]
        value=None if missing else sum(source[k]*w for k,w in zip(keys,weights))/sum(weights)
        report["results"].append({"id":"seagrass."+code,"label":label,"value":value,"unit":"%","score":None,
            "status":"REFUSED" if missing else "OK","grade":None if missing else " ".join(grade_seagrass(value)[:2]),
            "reason":"缺少："+"、".join(missing) if missing else None,"clause":"7.3.3、7.3.4 / 表2、3、4",
            "formula":"Σ(分项百分数×满分赋值)/Σ满分赋值","inputs":{"weights":dict(zip(keys,weights))},
            "evidence":[e for r in rows.values() for e in r.get('evidence',[])],"warnings":[]})
    try: comparable(data)
    except MissingInput as error:
        report["gaps"].append(str(error))
        for item in report['results']:
            item.update(status='REFUSED',grade=None,value=None,reason=str(error))
    if data.get('years') is None: report['warnings'].append('未提供修复年数，不能判定为5年后的长期效果评估。')
    elif n(data,'years',0)<5: report['warnings'].append('修复不足5年，仅作短期效果评估，宜以海草植被修复情况为主。')
    report["gaps"] += [f"{r['label']}：{r['reason']}" for r in report['results'] if r['reason']]
    report["warnings"].append("表3边界按从高到低首次命中；百分数不重复乘100。恢复率不自动当作总则100分生态得分。")
    report["status"]="PARTIAL" if report["gaps"] else "OK"
    return report


def evaluate_establishment(data):
    report=base_report('seagrass'); report['scope']='establishment'
    method=data.get('planting_method')
    if method not in ('transplant','seed'): raise MissingInput('初期成活评估须选择planting_method: transplant或seed')
    keys=['transplant_survival'] if method=='transplant' else ['seed_germination','seedling_survival']
    labels={'transplant_survival':'移植植株成活率','seed_germination':'种子萌发率','seedling_survival':'种苗成活率'}
    for key in keys:
        row=data.get('indicators',{}).get(key,{})
        item=row_result('seagrass',dict(id=key,label=labels[key],unit='%',method='ratio',clause='7.3.2'),row,data)
        if item['status']=='OK':
            try:
                if key=='transplant_survival': threshold=80
                else:
                    reviewed(row)
                    if not row.get('species'): raise MissingInput('种子/种苗评价须指明物种，不能套用统一80%阈值')
                    threshold=n(row,'threshold',0,100)
                item['grade']='措施效果较好，宜继续实施' if item['value']>=threshold else '宜分析原因并调整措施'
                item['inputs']=dict(row,threshold=threshold)
            except MissingInput as error: item.update(status='PARTIAL',reason=str(error))
        report['results'].append(item)
    report['gaps']=[r['reason'] for r in report['results'] if r['reason']]
    report['status']='PARTIAL' if report['gaps'] else 'OK'
    report['warnings'].append('初期成活评估通常在移植或萌发后3至6个月开展；不替代海草床长期效果评估。')
    return report


def evaluate_mangrove(data):
    report=base_report("mangrove"); rows=data.get("indicators",{})
    specifications=[]
    for spec in INDICATORS['mangrove']:
        if spec['id']=='heavy_metals':
            factors=rows.get('heavy_metals',{}).get('factors',[])
            if not isinstance(factors,list) or any(not isinstance(r,dict) for r in factors): raise MissingInput('重金属factors须为逐元素对象数组')
            if factors:
                names=[r.get('name') for r in factors]
                if not all(isinstance(k,str) and k.strip() for k in names) or len(set(names))!=len(names): raise MissingInput('重金属需不重复的元素名称')
                for index,row in enumerate(factors):
                    key=f'heavy_metals_{index}'
                    rows=dict(rows,**{key:row})
                    specifications.append(dict(spec,id=key,label=f'沉积物重金属：{row["name"]}'))
                continue
            report['gaps'].append('重金属须逐元素提供factors，不得合并浓度')
            continue
        specifications.append(spec)
    for spec in specifications:
        if not spec.get("necessary") and spec["id"] not in rows: continue
        row=rows.get(spec["id"],{})
        item=row_result("mangrove",spec,row,data)
        if item["value"] is not None and spec["method"]=="target":
            try:
                if row.get("unit")!=spec["unit"]: raise MissingInput(f"单位必须为 {spec['unit']}")
                if spec['id']!='elevation': n(row,'current',0)
                if spec['unit']=='%': n(row,'current',0,100)
                if spec['unit']=='比例': n(row,'current',0,1)
                if row.get("baseline") is not None:
                    item["change"]=item["value"]-n(row,"baseline")
                if not row.get("target_basis"): raise MissingInput("缺少目标值依据 target_basis")
                target=positive(row,"target")
                direction=row.get("direction")
                if direction not in ("正向","负向"): raise MissingInput("须明确正向或负向指标")
                score=item["value"]/target*100
                item.update(measured=item["value"],value=score,unit="%",grade=grade_target_attainment(score,direction)[0],
                            formula="Sij=Iij/Ci×100%；ΔIij=Iij−Ii",status="OK",reason=None)
            except MissingInput as error: item.update(status="PARTIAL",reason=str(error),grade=None)
        report["results"].append(item)
    try: comparable(data)
    except MissingInput as error: report["gaps"].append(str(error))
    report["gaps"] += [f"{r['label']}：{r['reason']}" for r in report['results'] if r['reason']]
    report["warnings"].append("红树林指南按指标判定目标实现程度，未规定跨指标综合加权等级；不凭空生成总分。成活率/保存率须按LY/T 2083和独立栽植批次测定。")
    report["status"]="PARTIAL" if report["gaps"] else "OK"
    return report


def evaluate_composite(data, systems):
    report=base_report("composite")
    try:
        documented(data)
        ecological=data.get("ecological",{})
        if ecological.get("system"):
            source=systems.get(ecological["system"],{})
            eco=source.get("score")
            if eco is None or source.get('status')!='OK': raise MissingInput("所选生态评价没有完整100分制得分，不能用单项恢复率代替")
        else:
            reviewed(ecological); documented(ecological)
            eco=n(ecological,"score",0,100)
        service=data.get("service",{})
        documented(service)
        years=positive(service,"years")
        delta=n(service,"area_after_ha",0)-n(service,"area_before_ha",0)
        ratio=years*delta*positive(service,"value_cny_ha_year")*positive(service,"local_gdp")/(positive(service,"national_gdp")*positive(service,"cost_cny"))
        if ratio<0: raise MissingInput("服务价值投入产出水平为负，附录D未给出负分处理口径，须专业核定")
        value_score=50 if ratio>=1.5 else ratio*40-10 if ratio>1 else ratio*30
        economics=data.get("economic_surveys",[]); social=data.get("social_surveys",[])
        if len(economics)<10: raise MissingInput("经济效益调查至少10份")
        if len(social)<60: raise MissingInput("社会满意度调查至少60份")
        if sum(r.get("expert") is True for r in social)/len(social)<.2: raise MissingInput("专家调查表比例不足20%")
        for collection,maximum in ((economics,20),(social,30)):
            identifiers=[r.get("id") for r in collection]
            if not all(identifiers) or len(set(identifiers))!=len(identifiers): raise MissingInput("调查表须有唯一编号，不得重复计票")
            for row in collection:
                documented(row)
                if maximum==20 and n(row,'score',0,20) not in (0,5,10,15,20): raise MissingInput('经济问卷须按附录B选择0/5/10/15/20分')
                if maximum==30:
                    values=vector(row,'questions',0,6)
                    if len(values)!=5: raise MissingInput('社会满意度须逐份提供5道题得分')
                    if type(row.get('expert')) is not bool: raise MissingInput('每份社会问卷须明确是否为专家expert')
                    if 'score' in row and not math.isclose(n(row,'score',0,30),sum(values)): raise MissingInput('社会问卷总分与5题合计不符')
        economy=mean(r["score"] for r in economics); satisfaction=mean(sum(r['questions']) for r in social)
        benefits=value_score+economy+satisfaction
        score=number(eco,"生态得分",0,100)*.7+benefits*.3
        report.update(score=score,grade="优秀" if score>=90 else "良好" if score>=75 else "合格" if score>=60 else "不合格",status="OK")
        for key,label,value,unit,formula,clause in [
            ("service_ratio","服务价值投入产出水平",ratio,"","n×(S1−S0)×Pe×Gr/(G×C)","附录A 公式(A.1)"),
            ("service_score","服务价值投入产出得分",value_score,"分","De≥1.5:50；1<De<1.5:40De−10；0≤De≤1:30De","附录D"),
            ("economic","经济效益得分",economy,"分","调查表得分算术平均","8.2.2"),
            ("social","社会满意度得分",satisfaction,"分","调查表得分算术平均","8.2.3"),
            ("benefit","效益类得分",benefits,"分","服务价值得分+经济效益得分+满意度得分","8.2.4"),
            ("total","项目综合成效",score,"分","生态类得分×0.7+效益类得分×0.3","8.3")]:
            report["results"].append(dict(id="composite."+key,label=label,value=value,unit=unit,score=None,
                grade=report["grade"] if key=="total" else None,status="OK",reason=None,formula=formula,clause=clause,
                inputs=data,evidence=data['evidence']+service['evidence']+[e for r in economics+social for e in r['evidence']],warnings=[]))
    except (MissingInput,KeyError,TypeError) as error: report["gaps"].append(str(error))
    report["warnings"].append("按用户提供的总则报批稿试算；调查评分和服务价值参数必须有项目依据，不使用隐含默认值。")
    return report


def evaluate(system, data, systems=None):
    if not isinstance(data,dict): raise MissingInput("评价输入必须为对象")
    for key in ('indicators','weights','interpretations','exclusions'):
        if key in data and not isinstance(data[key],dict): raise MissingInput(f'{key}须为对象')
    indicators=data.get('indicators',{})
    allowed={s['id'] for s in INDICATORS.get(system,[])} | ({'transplant_survival','seed_germination','seedling_survival'} if system=='seagrass' else set())
    unknown=set(indicators)-allowed
    if unknown: raise MissingInput('未知指标编号：'+','.join(sorted(unknown)))
    if any(not isinstance(row,dict) for row in indicators.values()): raise MissingInput('指标输入须为对象')
    if system in ("tidal_flat","bay","estuary"): return evaluate_scored(system,data)
    if system=="seagrass": return evaluate_seagrass(data)
    if system=="mangrove": return evaluate_mangrove(data)
    if system=="composite": return evaluate_composite(data,systems or {})
    raise MissingInput(f"未知生态系统 {system}")

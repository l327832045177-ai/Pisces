import copy
import json
import math
import tempfile
import unittest
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path

from ecoagent.assessment import MissingInput, calculate, evaluate, interpolate
from ecoagent.assessment_catalog import INDICATORS, GROUPS, MEASURES, QUESTIONS, increasing, decreasing
from ecoagent.assessment_io import initialize, selection, INPUT_PATH, validate_evidence
from ecoagent.facts import build
from ecoagent.gui_snapshot import snapshot
from ecoagent.report import ReportBuilder
from ecoagent.check_report import check
from ecoagent.tools import REGISTRY, ToolContext, ToolCall, ErrorCode

EVIDENCE=[{"file":"evidence.txt","location":"第1行"}]
REVIEW={"reviewer":"测试审核人","basis":"测试口径，非真实项目确认"}


def complete_input(system):
    data={"comparability":dict(REVIEW,confirmed=True),"indicators":{},"interpretations":{q:REVIEW for q in QUESTIONS}}
    if system in GROUPS:
        data.update(weights={g:1/len(GROUPS[system]) for g in GROUPS[system]},
                    weight_review=REVIEW, measures=list(MEASURES[system])[:1],score_policy=dict(REVIEW,method='linear_in_band'))
    for spec in INDICATORS[system]:
        method=spec['method']; value=spec['bands'][-1][1] if spec.get('bands') else 1
        if spec.get('bands') and spec['bands'][0][4]==100: value=1
        row={'evidence':copy.deepcopy(EVIDENCE),'unit':spec['unit']}
        if method=='change': row.update(baseline=100,current=100+value)
        elif method=='reduction': row.update(baseline=100,current=100-value)
        elif method=='ratio': row.update(numerator=value,denominator=100)
        elif method=='shannon': row.update(counts=[1]*20)
        elif method=='mean_percent': row.update(values=[value])
        elif method=='measured': row.update(current=value)
        elif method=='mean_difference': row.update(baseline_values=[0],current_values=[value])
        elif method=='pass_change': row.update(baseline_pass=0,baseline_total=100,current_pass=value,current_total=100,criterion='测试中以一类/一二类判定')
        elif method=='species_change': row.update(species=[{'name':'测试种','baseline':100,'current':100+value}])
        elif method=='pollutant_reduction': row.update(pairs=[{'baseline':200,'current':100}])
        elif method=='category': row.update(category=next(iter(spec['categories'])),score=90,**REVIEW)
        elif method=='carbon': row.update(baseline_components={k:1 for k in ('biomass','soil','deadwood','litter')},current_components={k:2 for k in ('biomass','soil','deadwood','litter')},years=2)
        else: row.update(current=1,target=1,baseline=.25,control_baseline=.25,control_current=.25,target_basis='模拟项目目标',direction='正向')
        data['indicators'][spec['id']]=row
    if system=='mangrove':
        data['indicators']['heavy_metals']={'factors':[dict(data['indicators']['heavy_metals'],name='Cu')]}
    return data


def composite_input():
    return {'evidence':EVIDENCE,'ecological':dict(REVIEW,score=100,evidence=EVIDENCE),
            'service':dict(years=20,area_before_ha=0,area_after_ha=1,value_cny_ha_year=100,
                           local_gdp=1,national_gdp=1,cost_cny=1000,evidence=EVIDENCE),
            'economic_surveys':[dict(id=str(i),score=20,evidence=EVIDENCE) for i in range(10)],
            'social_surveys':[dict(id=str(i),score=30,questions=[6]*5,expert=i<12,evidence=EVIDENCE) for i in range(60)]}


class FormulaTests(unittest.TestCase):
    def test_before_after_sign_and_denominator(self):
        self.assertEqual(calculate('change',dict(baseline=100,current=110))[0],10)
        self.assertEqual(calculate('reduction',dict(baseline=100,current=90))[0],10)
        self.assertEqual(calculate('pollutant_reduction',dict(pairs=[dict(baseline=3,current=2)]))[0],50)

    def test_pass_rates_are_percentage_point_changes(self):
        value,_=calculate('pass_change',dict(baseline_pass=2,baseline_total=10,current_pass=8,current_total=20,criterion='一类'))
        self.assertAlmostEqual(value,20)

    def test_diversity_uses_natural_log_as_supplied_standards(self):
        self.assertEqual(calculate('shannon',{'counts':[2,2,2,2]})[0],math.log(4))
        with self.assertRaises(MissingInput): calculate('shannon',{'counts':[0,0]})

    def test_species_changes_average_rates_not_mixed_units(self):
        value,_=calculate('species_change',{'species':[{'name':'A','baseline':100,'current':200},{'name':'B','baseline':1,'current':1}]})
        self.assertEqual(value,50)

    def test_carbon_uses_all_four_pools_and_elapsed_years(self):
        row=complete_input('mangrove')['indicators']['carbon']
        self.assertEqual(calculate('carbon',row)[0],2)
        del row['baseline_components']['soil']
        with self.assertRaises(MissingInput): calculate('carbon',row)

    def test_invalid_finite_values_and_zero_denominators(self):
        for base in (0,True,float('nan'),float('inf'),None,'<0.002',-1):
            with self.subTest(base=base),self.assertRaises(MissingInput): calculate('change',dict(baseline=base,current=2))
        with self.assertRaises(MissingInput): calculate('ratio',dict(numerator=11,denominator=10))

    def test_scoring_preserves_open_boundaries_and_no_extrapolation(self):
        bands=increasing(0,25,50,100)
        self.assertEqual(interpolate(25,bands),60)
        self.assertEqual(interpolate(50,bands),75)
        self.assertGreater(interpolate(50.0001,bands),76)
        self.assertEqual(interpolate(100,bands),100)
        with self.assertRaises(MissingInput): interpolate(101,bands)
        self.assertEqual(interpolate(20,decreasing(20,60,80)),75)
        self.assertEqual(interpolate(60,decreasing(20,60,80)),60)


class EcosystemTests(unittest.TestCase):
    def test_score_range_does_not_imply_unapproved_precise_score(self):
        data=complete_input('bay'); data.pop('score_policy')
        report=evaluate('bay',data)
        self.assertIsNone(report['score'])
        self.assertEqual(report['results'][0]['scoreRange'],[76,100])
        self.assertIsNone(report['results'][0]['score'])
        data['indicators']['tidal_volume'].update(score=88,**REVIEW)
        self.assertEqual(evaluate('bay',data)['results'][0]['score'],88)

    def test_tidal_area_denominator_is_whole_project_area(self):
        data=complete_input('tidal_flat')
        data['indicators']['area'].update(numerator=20,denominator=200)
        row=evaluate('tidal_flat',data)['results'][0]
        self.assertEqual(row['value'],10)

    def test_seagrass_short_term_scope_and_unconfirmed_comparability(self):
        data=complete_input('seagrass'); data.update(scope='vegetation',years=2)
        data['indicators']={k:v for k,v in data['indicators'].items() if k in ('area','coverage','shoot_density')}
        report=evaluate('seagrass',data)
        self.assertEqual(report['status'],'OK',report['gaps'])
        self.assertEqual(len(report['results']),8)
        data['comparability']['confirmed']=False
        self.assertTrue(all(r['value'] is None and r['grade'] is None for r in evaluate('seagrass',data)['results']))

    def test_initial_seagrass_survival_and_species_specific_seed_rules(self):
        data={'scope':'establishment','planting_method':'transplant','indicators':{'transplant_survival':dict(numerator=80,denominator=100,evidence=EVIDENCE)}}
        report=evaluate('seagrass',data)
        self.assertEqual(report['status'],'OK')
        self.assertIn('较好',report['results'][0]['grade'])
        data.update(planting_method='seed',indicators={'seed_germination':dict(numerator=80,denominator=100,evidence=EVIDENCE)})
        self.assertEqual(evaluate('seagrass',data)['status'],'PARTIAL')

    def test_survey_questions_and_discrete_economic_scores_are_validated(self):
        data=composite_input(); data['economic_surveys'][0]['score']=19
        self.assertIsNone(evaluate('composite',data)['score'])
        data=composite_input(); data['social_surveys'][0]['questions']=[6]*4
        self.assertIsNone(evaluate('composite',data)['score'])
        data=composite_input(); data['social_surveys'][0]['score']=29
        self.assertIsNone(evaluate('composite',data)['score'])

    def test_all_three_scoring_tables_compute_independently(self):
        for system,count in [('tidal_flat',14),('bay',14),('estuary',20)]:
            with self.subTest(system=system):
                report=evaluate(system,complete_input(system))
                self.assertEqual(len(report['results']),count)
                self.assertEqual(report['status'],'OK',report['gaps'])
                self.assertGreater(report['score'],90)
                self.assertIsNone(report['grade'])
                self.assertFalse(report['formal'])
                self.assertAlmostEqual(sum(r['weight'] for r in report['results']),1)

    def test_missing_indicator_does_not_redistribute_weights(self):
        data=complete_input('bay'); del data['indicators']['tidal_volume']
        report=evaluate('bay',data)
        self.assertIsNone(report['score'])
        self.assertTrue(any('不对其余项' in s for s in report['gaps']))

    def test_unapproved_and_invalid_weights_refuse_total(self):
        for variant in ('review','sum','mandatory','average'):
            data=complete_input('bay')
            if variant=='review': data.pop('weight_review')
            if variant=='sum': data['weights']['hydrodynamics']=.1
            if variant=='mandatory': data['weights'].pop('quality')
            if variant=='average': data['weights'].update(hydrodynamics=.1,resources=.3)
            with self.subTest(variant=variant): self.assertIsNone(evaluate('bay',data)['score'])

    def test_qualitative_scoring_cannot_leave_its_band(self):
        data=complete_input('bay'); data['indicators']['stability'].update(category='明显冲刷',score=90)
        self.assertIsNone(evaluate('bay',data)['score'])

    def test_draft_ambiguity_requires_recorded_interpretation(self):
        data=complete_input('estuary'); data['interpretations'].pop('Q-EST-POLLUTANT')
        self.assertIsNone(evaluate('estuary',data)['score'])

    def test_seagrass_full_indices_and_control_formula(self):
        report=evaluate('seagrass',complete_input('seagrass'))
        for row in report['results']:
            if row['id'].endswith(('vegetation_recovery','ecosystem_recovery','vegetation_restoration')):
                self.assertAlmostEqual(row['value'],100)
        self.assertEqual(report['status'],'OK',report['gaps'])
        self.assertIsNone(report['score'])  # A recovery percentage is not a general-rules ecological score.

    def test_environment_table5_without_targets(self):
        data=complete_input('seagrass')
        row=data['indicators']['do']; row.pop('target'); row['current']=5
        report=evaluate('seagrass',data)
        result=next(r for r in report['results'] if r['id']=='seagrass.do')
        self.assertEqual(result['value'],20)  # 5 / 25 * 100, not 5 or 500.

    def test_mangrove_has_no_seagrass_dependency_or_invented_total(self):
        report=evaluate('mangrove',complete_input('mangrove'))
        self.assertEqual(report['status'],'OK',report['gaps'])
        self.assertIsNone(report['score'])
        self.assertEqual(next(r for r in report['results'] if r['id']=='mangrove.area')['grade'],'实现')
        self.assertEqual(next(r for r in report['results'] if r['id']=='mangrove.area')['change'],.75)

    def test_composite_full_formula_and_survey_gates(self):
        data=composite_input(); report=evaluate('composite',data)
        self.assertEqual(report['score'],100)
        self.assertEqual(report['grade'],'优秀')
        for variant in ('count','expert','duplicates','evidence'):
            bad=copy.deepcopy(data)
            if variant=='count': bad['economic_surveys'].pop()
            if variant=='expert': bad['social_surveys'][0]['expert']=False
            if variant=='duplicates': bad['social_surveys'][0]['id']='1'
            if variant=='evidence': bad['service']['evidence']=[]
            with self.subTest(variant=variant): self.assertIsNone(evaluate('composite',bad)['score'])

    def test_composite_cannot_take_seagrass_recovery_as_score(self):
        data=composite_input(); data['ecological']={'system':'seagrass'}
        self.assertIsNone(evaluate('composite',data,{'seagrass':{'score':None}})['score'])


class ProjectIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.root=Path(self.temp.name)
        (self.root/'evidence.txt').write_text('模拟验证数据，不用于真实评价',encoding='utf8')

    def tearDown(self): self.temp.cleanup()

    def setup_project(self,systems,composite=False):
        (self.root/'.pisces-ecology.json').write_text(json.dumps({'projectId':'TEST','assessment':{'version':1,'ecosystems':systems,'composite':composite}}),encoding='utf8')
        initialize(self.root)
        payload={'schemaVersion':1,'systems':{s:complete_input(s) for s in systems}}
        if composite: payload['systems']['composite']=composite_input()
        (self.root/INPUT_PATH).write_text(json.dumps(payload,ensure_ascii=False),encoding='utf8')

    def test_new_empty_project_loads_with_rule_requirements(self):
        (self.root/'.pisces-ecology.json').write_text(json.dumps({'projectId':'EMPTY','assessment':{'version':1,'ecosystems':['bay'],'composite':False}}),encoding='utf8')
        initialize(self.root); view=snapshot(build(self.root))
        self.assertEqual(view['project']['id'],'EMPTY')
        self.assertEqual(view['project']['assessment']['ecosystems'],['bay'])
        self.assertTrue(view['gaps'])

    def test_selected_systems_reopen_and_generate_matching_report(self):
        self.setup_project(['mangrove','bay'],True)
        pack=build(self.root)
        self.assertEqual(set(pack.assessments),{'mangrove','bay','composite'})
        self.assertFalse(any(k.startswith('SG-') for k in pack.results))
        document=ReportBuilder(pack,self.root/'report.docx').build()
        validation=check(document,pack)
        self.assertEqual(validation['failed'],0,validation['errors'])
        self.assertEqual(selection(self.root)['ecosystems'],['mangrove','bay'])

    def test_each_mcp_tool_and_input_changes(self):
        self.setup_project(['seagrass','mangrove','tidal_flat','bay','estuary'],True)
        context=ToolContext(self.root)
        for system in ['seagrass','mangrove','tidal_flat','bay','estuary','composite']:
            call=ToolCall(tool='eco_assessment_'+system,arguments={},project_root=str(self.root))
            result=REGISTRY.call(call,context)
            self.assertTrue(result.ok,(system,result.error_message))
            self.assertEqual(result.result['system'],system)
        path=self.root/INPUT_PATH; data=json.loads(path.read_text(encoding='utf8'))
        previous_snapshot=context.snapshot_id
        data['systems']['bay']['indicators']['tidal_volume']['current']=105
        path.write_text(json.dumps(data),encoding='utf8')
        updated=REGISTRY.call(ToolCall(tool='eco_assessment_bay',arguments={},project_root=str(self.root)),context)
        self.assertAlmostEqual(updated.result['results'][0]['value'],5)
        self.assertNotEqual(updated.provenance['snapshot_id'],previous_snapshot)

    def test_six_tools_over_real_stdio_protocol(self):
        self.setup_project(['seagrass','mangrove','tidal_flat','bay','estuary'],True)
        env=dict(os.environ,PYTHONPATH=str(Path(__file__).resolve().parents[1]/'src'),PYTHONIOENCODING='utf-8')
        process=subprocess.Popen([sys.executable,'-m','ecoagent.mcp_server','--project',str(self.root)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,text=True,encoding='utf8')
        received=queue.Queue()
        errors=[]
        def read_errors():
            for line in process.stderr: errors.append(line)
        error_reader=threading.Thread(target=read_errors,daemon=True); error_reader.start()
        def read():
            for line in process.stdout: received.put(json.loads(line))
        reader=threading.Thread(target=read,daemon=True); reader.start()
        def call(identifier,method,params):
            process.stdin.write(json.dumps(dict(jsonrpc='2.0',id=identifier,method=method,params=params))+'\n'); process.stdin.flush()
            while True:
                try: message=received.get(timeout=45)
                except queue.Empty: self.fail(f'MCP timeout: {params}; process={process.poll()}; stderr={"".join(errors)[-5000:]}')
                if message.get('id')==identifier:
                    self.assertNotIn('error',message)
                    return message['result']
        try:
            call(1,'initialize',dict(protocolVersion='2024-11-05',capabilities={},clientInfo=dict(name='assessment-test',version='1')))
            process.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); process.stdin.flush()
            names={item['name'] for item in call(2,'tools/list',{})['tools']}
            for index,system in enumerate(['seagrass','mangrove','tidal_flat','bay','estuary','composite'],3):
                name='eco_assessment_'+system
                self.assertIn(name,names)
                result=call(index,'tools/call',dict(name=name,arguments={'action':'evaluate'}))
                self.assertFalse(result.get('isError'),result)
                payload=json.loads(result['content'][0]['text'])
                self.assertEqual(payload['result']['system'],system)
                self.assertEqual(payload['status'],'ok',payload.get('summary'))
        finally:
            process.stdin.close(); process.terminate()
            try: process.wait(timeout=10)
            except subprocess.TimeoutExpired: process.kill(); process.wait()
            reader.join(timeout=5); error_reader.join(timeout=5); process.stdout.close(); process.stderr.close()

    def test_invalid_one_ecosystem_does_not_break_other_selected_system(self):
        self.setup_project(['bay','mangrove'])
        path=self.root/INPUT_PATH; payload=json.loads(path.read_text(encoding='utf8'))
        payload['systems']['bay']['indicators']['tidal_volume']['evidence'][0]['file']='missing.txt'
        path.write_text(json.dumps(payload),encoding='utf8')
        pack=build(self.root)
        self.assertEqual(pack.assessments['bay']['status'],'REFUSED')
        self.assertEqual(pack.assessments['mangrove']['status'],'OK')

    def test_wrong_ecosystem_and_path_escape_are_rejected(self):
        self.setup_project(['mangrove'])
        response=REGISTRY.call(ToolCall(tool='eco_assessment_bay',arguments={},project_root=str(self.root)),ToolContext(self.root))
        self.assertEqual(response.error_code,ErrorCode.MISSING_INPUT)
        with self.assertRaises(MissingInput): validate_evidence(self.root,{'evidence':[{'file':'../outside.txt','location':'第1行'}]}, {})

    def test_template_initialization_never_overwrites_existing_data(self):
        self.setup_project(['bay']); before=(self.root/INPUT_PATH).read_bytes()
        initialize(self.root)
        self.assertEqual((self.root/INPUT_PATH).read_bytes(),before)

    def test_unknown_ecosystem_is_not_silently_defaulted(self):
        (self.root/'.pisces-ecology.json').write_text(json.dumps({'assessment':{'version':1,'ecosystems':['coral'],'composite':False}}),encoding='utf8')
        with self.assertRaises(MissingInput): selection(self.root)

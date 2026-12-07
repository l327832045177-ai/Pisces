import shutil
import tempfile
import unittest
from pathlib import Path

from ecoagent.facts import build
from ecoagent.gui_snapshot import snapshot, _phase_of
from ecoagent.model import Status
from ecoagent.report import ReportBuilder
from ecoagent.tools import REGISTRY, ErrorCode, ToolCall, ToolContext


FIXTURE = Path(__file__).resolve().parents[1] / '交付成果' / '海洋生态修复功能测试样例'


def check_environment_only_project(tmp_path):
    source = FIXTURE / '01_项目输入'
    target = tmp_path / '01_项目输入'
    shutil.copytree(source / '00_项目公共资料', target / '00_项目公共资料')
    phase = next(p for p in source.iterdir() if p.is_dir() and p.name.startswith('T0'))
    dest = target / phase.name
    (dest / '监测原表').mkdir(parents=True)
    shutil.copy2(phase / '调查期次.csv', dest / '调查期次.csv')
    water = next((phase / '监测原表').glob('*水体环境*.xlsx'))
    shutil.copy2(water, dest / '监测原表' / water.name)
    pack = build(tmp_path)
    assert pack.dataset.observations
    assert not pack.claims
    assert all(r.status == Status.REFUSED and r.grade is None for r in pack.results.values())
    assert not any(k.startswith(('SG-', 'MG-')) for k in pack.results)
    view = snapshot(pack)
    assert view['project']['observations'] > 0
    assert view['project']['reports'] == 1
    assert view['monitoring']
    output = tmp_path / 'artifacts' / 'unsupported.docx'
    try:
        ReportBuilder(pack, output).build()
    except ValueError as error:
        assert '专属评价规则尚未接入' in str(error)
    else:
        raise AssertionError('Unsupported assessment must not use the seagrass report')
    result = REGISTRY.call(
        ToolCall(tool='report_artifacts_build_docx', arguments={'file_name': output.name},
                 project_root=str(tmp_path)),
        ToolContext(project_root=tmp_path, artifacts_dir=output.parent),
    )
    assert result.error_code == ErrorCode.MISSING_INPUT
    assert '专属评价规则尚未接入' in result.error_message
    assert not output.parent.exists()


class NonSeagrassProjectTests(unittest.TestCase):
    def test_environment_only_project_retains_data_without_unrelated_grades(self):
        with tempfile.TemporaryDirectory() as directory:
            check_environment_only_project(Path(directory))

    def test_post_phase_remains_post_when_tracking_exists(self):
        order = ['T0', 'T1', 'T2', 'T3']
        self.assertEqual(_phase_of('T2', '修复后评估', order), 'post')
        self.assertEqual(_phase_of('T3', '长期跟踪', order), 'tracking')

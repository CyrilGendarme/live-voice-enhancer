import numpy as np

from src.dsp import create_module
from src.engine.chain import Chain


def test_preset_round_trip(tmp_path):
    chain = Chain([create_module("eq_band", params={"type": "high-pass", "freq": 90.0}),
                   create_module("compressor", enabled=False)])
    path = tmp_path / "p.json"
    chain.save(path)
    other = Chain()
    assert other.load(path) == []
    assert [m.to_dict() for m in other.modules] == [m.to_dict() for m in chain.modules]


def test_unknown_module_is_skipped():
    chain = Chain()
    warnings = chain.load_dict({"modules": [{"type": "nope"}, {"type": "gain"}]})
    assert len(warnings) == 1 and len(chain.modules) == 1


def test_structure_changes_and_bypass():
    a, b, c = (create_module("gain", params={"gain_db": g}) for g in (0.0, -6.0, 6.0))
    chain = Chain([a, b])
    chain.prepare(48_000)
    chain.append(c)
    chain.move(c, 0)
    assert chain.modules == [c, a, b]
    chain.remove(a)
    assert chain.modules == [c, b]
    x = np.ones(64)
    assert np.allclose(chain.process(x), 1.0)
    chain.bypass = True
    chain.output_gain = 0.5
    assert np.allclose(chain.process(x), 0.5)


def test_failing_module_is_disabled_not_fatal():
    class Boom(type(create_module("gain"))):
        def process_block(self, block):
            raise RuntimeError("boom")

    bad = Boom()
    chain = Chain([bad, create_module("gain", params={"gain_db": -6.0})])
    chain.prepare(48_000)
    out = chain.process(np.ones(32))
    assert not bad.enabled
    assert chain.last_error is not None
    assert np.allclose(out, 10 ** (-6 / 20))

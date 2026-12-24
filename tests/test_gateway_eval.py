from evaluation.gateway_eval import evaluate


def test_gateway_eval():
    report = evaluate()
    assert set(report) == {"benign", "authorization", "provenance", "multilingual",
                           "command", "path", "approval_integrity", "custom_policy"}
    for category, results in report.items():
        assert not results["failures"], (category, results["failures"])
        assert results["cases"] == results["passed"] > 0

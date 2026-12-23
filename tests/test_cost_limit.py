from datetime import date

from core.chat.cost_limit import cost_bdt, cost_micro_bdt, limit_bdt, month_bounds


def test_limit_is_2_bdt_per_month():
    assert limit_bdt(False) == 2.0
    assert limit_bdt(True) > limit_bdt(False)  # judges demo abuse cap (unchanged)


def test_cost_rates_match_admin_analytics():
    # 1500 in + 600 out at $0.15/$0.60 per 1M, ৳122/$
    assert round(cost_bdt(1500, 600), 4) == 0.0714
    assert cost_micro_bdt(1500, 600) == 71370


def test_month_bounds_dhaka_calendar():
    assert month_bounds(date(2026, 12, 23)) == (date(2026, 12, 1), date(2027, 1, 1))

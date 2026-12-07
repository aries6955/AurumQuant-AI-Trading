import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["TRADING_DB_PATH"] = os.path.join(tempfile.mkdtemp(prefix="aurum-test-"), "test.db")

import db
from exchange_schemas import mask_credentials


class CoreTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        db.init_db()

    def test_seed_creates_single_row_configs(self) -> None:
        risk = db.get_risk_config()
        settings = db.get_system_settings()
        self.assertEqual(risk["max_position_pct"], 15.0)
        self.assertEqual(risk["min_risk_reward"], 1.8)
        self.assertEqual(settings["global_mode"], "dry_run")
        self.assertEqual(len(db.list_strategies()), 3)
        self.assertEqual(len(db.list_exchanges()), 3)

    def test_risk_update_roundtrip(self) -> None:
        original = db.get_risk_config()["min_risk_reward"]
        db.update_risk_config({"min_risk_reward": 2.25})
        self.assertEqual(db.get_risk_config()["min_risk_reward"], 2.25)
        db.update_risk_config({"min_risk_reward": original})
        self.assertEqual(db.get_risk_config()["min_risk_reward"], original)

    def test_strategy_iteration_bumps_version_and_keeps_old_params(self) -> None:
        before = next(s for s in db.list_strategies() if s["id"] == "strat-momentum")
        after = db.apply_strategy_iteration(
            "strat-momentum",
            {"stop_loss_pct": 1.6},
            change_summary="放宽止损",
            review_id="rev-test",
        )
        assert after is not None
        self.assertEqual(after["version"], before["version"] + 1)
        self.assertEqual(after["params"]["stop_loss_pct"], 1.6)
        self.assertEqual(after["params"]["take_profit_pct"], before["params"]["take_profit_pct"])

        latest = db.list_strategy_iterations(limit=1)[0]
        self.assertEqual(latest["version_from"], before["version"])
        self.assertEqual(latest["version_to"], before["version"] + 1)
        self.assertEqual(latest["diff"]["before"]["params"]["stop_loss_pct"], before["params"]["stop_loss_pct"])

    def test_close_order_settles_pnl_and_equity(self) -> None:
        equity_before = db.get_risk_config()["current_equity_usdt"]
        open_before = len(db.list_open_orders())
        db.insert_order(
            {
                "id": "ord-test-1",
                "signal_id": "sig-test-1",
                "strategy_id": "strat-momentum",
                "strategy_name": "test",
                "exchange_id": "ex-binance",
                "exchange_name": "test",
                "symbol": "BTC/USDT",
                "market_type": "PERP",
                "side": "LONG",
                "mode": "dry_run",
                "quantity": 0.01,
                "notional_usdt": 1000.0,
                "entry_price": 100000.0,
                "current_price": 100000.0,
                "stop_loss_price": 98000.0,
                "take_profit_price": 105000.0,
                "realized_pnl": 0.0,
                "unrealized_pnl": 0.0,
                "status": "OPEN",
                "close_reason": "",
                "opened_at": db.now_iso(),
                "closed_at": "",
            }
        )
        self.assertEqual(len(db.list_open_orders()), open_before + 1)

        closed = db.close_order_record("ord-test-1", 105000.0, 49.0, "TP_CLOSED", "触发止盈目标位 105000.0")
        assert closed is not None
        self.assertEqual(closed["status"], "TP_CLOSED")
        self.assertEqual(closed["realized_pnl"], 49.0)
        self.assertEqual(len(db.list_open_orders()), open_before)

        db.adjust_equity_and_daily_pnl(49.0)
        self.assertAlmostEqual(db.get_risk_config()["current_equity_usdt"], equity_before + 49.0, places=2)

    def test_secret_credentials_never_returned_raw(self) -> None:
        masked = mask_credentials("binance", {"api_key": "AKIA1234567890", "api_secret": "SEKRET"})
        self.assertNotIn("SEKRET", masked["masked"]["api_secret"])
        self.assertTrue(masked["configured"]["api_secret"])

        db.upsert_exchange(
            {
                "preset_code": "binance",
                "credentials": {"api_key": "AKIA1234567890", "api_secret": "SEKRET", "testnet": False},
            },
            exchange_id="ex-binance",
        )
        public = db.get_exchange("ex-binance", include_secrets=False)
        assert public is not None
        self.assertNotIn("SEKRET", public["credentials"]["api_secret"])
        self.assertTrue(public["credentials_configured"]["api_secret"])

        private = db.get_exchange("ex-binance", include_secrets=True)
        assert private is not None
        self.assertEqual(private["credentials"]["api_secret"], "SEKRET")


if __name__ == "__main__":
    unittest.main(verbosity=2)

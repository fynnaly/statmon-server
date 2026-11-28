"""Unit tests for core.events and core.audit."""

from __future__ import annotations

import unittest

from backend.core.audit import query_audit, record_audit
from backend.core.database import init_db
from backend.core.events import EventBus


class EventBusTests(unittest.IsolatedAsyncioTestCase):
    async def test_broadcasts_to_multiple_subscribers_and_cleans_up(self) -> None:
        bus = EventBus()
        self.assertEqual(bus.subscriber_count, 0)

        async with bus.subscribe() as q1, bus.subscribe() as q2:
            self.assertEqual(bus.subscriber_count, 2)
            sent = await bus.publish("app.status", slug="absen-app", status="running")
            self.assertEqual(sent, {"e": "app.status", "slug": "absen-app", "status": "running"})
            self.assertEqual(await q1.get(), sent)
            self.assertEqual(await q2.get(), sent)

        self.assertEqual(bus.subscriber_count, 0)

    async def test_drops_oldest_event_when_subscriber_queue_is_full(self) -> None:
        bus = EventBus(max_queue_size=2)
        async with bus.subscribe() as queue:
            await bus.publish("log.line", seq=1)
            await bus.publish("log.line", seq=2)
            await bus.publish("log.line", seq=3)

            first = await queue.get()
            second = await queue.get()
            self.assertEqual(first["seq"], 2)
            self.assertEqual(second["seq"], 3)

    async def test_rejects_empty_event_type(self) -> None:
        bus = EventBus()
        with self.assertRaises(ValueError):
            await bus.publish("   ")


class AuditTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = init_db(":memory:")
        with self.conn:
            cursor = self.conn.execute(
                """
                INSERT INTO users (username, name, role, password_hash, created_at)
                VALUES ('ghif', 'Ghif', 'admin', 'hash', '2026-11-28T00:00:00Z')
                """
            )
            self.user_id = int(cursor.lastrowid)

    def tearDown(self) -> None:
        self.conn.close()

    def test_record_and_query_audit_with_filters(self) -> None:
        row1 = record_audit(
            self.conn,
            actor_id=self.user_id,
            action="app.start",
            target="absen-app",
            ip="127.0.0.1",
            detail={"port": 3001},
            ts="2026-11-28T01:00:00Z",
        )
        row2 = record_audit(
            self.conn,
            actor_id=None,
            action="system.boot",
            target="panel",
            detail="startup ok",
            ts="2026-11-28T02:00:00Z",
        )
        self.assertGreater(row2, row1)

        all_rows = query_audit(self.conn)
        self.assertEqual(len(all_rows), 2)
        self.assertEqual(all_rows[0]["action"], "system.boot")
        self.assertEqual(all_rows[0]["detail"], "startup ok")
        self.assertEqual(all_rows[1]["actor_username"], "ghif")
        self.assertEqual(all_rows[1]["detail"], {"port": 3001})

        filtered = query_audit(
            self.conn,
            actor_id=self.user_id,
            action="app.start",
            since="2026-11-28T00:30:00Z",
        )
        self.assertEqual(len(filtered), 1)
        self.assertEqual(filtered[0]["target"], "absen-app")

    def test_rejects_empty_action(self) -> None:
        with self.assertRaises(ValueError):
            record_audit(self.conn, actor_id=None, action=" ")


if __name__ == "__main__":
    unittest.main()

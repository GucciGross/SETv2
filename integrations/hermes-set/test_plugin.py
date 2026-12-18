import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import AsyncMock, Mock, patch

spec = importlib.util.spec_from_file_location("hermes_set", Path(__file__).with_name("__init__.py"))
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)
team, member, channel = "T12345678", "U12345678", "D12345678"


@patch.dict(os.environ, {"SET_SLACK_TEAM":team, "SET_SLACK_MEMBER":member,
                         "SET_SLACK_CHANNEL":channel, "SET_ORIGIN":"https://set.example.invalid",
                         "SET_BINDING":"example", "SET_CONNECTOR_KEY":"synthetic"})
class Gateway(unittest.IsolatedAsyncioTestCase):
    def test_register(self):
        ctx = Mock()
        plugin.register(ctx)
        ctx.register_platform_handler.assert_called_once_with("slack", plugin._wire)
        ctx.register_slack_action_handler.assert_any_call("set_approve", plugin._clicked)

    async def test_existing_connection(self):
        client = AsyncMock()
        client.conversations_open.return_value = {"channel":{"id":channel}}
        result = {"ok":True,"channel":channel,"ts":"1234567890.0001"}
        client.chat_postMessage.return_value = client.chat_update.return_value = result
        card = dict(id="card",version=1,channel=channel,member=member,lease="test",
                    text="Review procedure",blocks=[{"type":"divider"}],thread_ts="1234567888.0002",ts=None)
        with patch.object(plugin, "relay", new_callable=AsyncMock) as send:
            await plugin.dispatch(client,team,card)
            self.assertEqual(client.chat_postMessage.await_args.kwargs["thread_ts"],card["thread_ts"])
            self.assertEqual(send.await_args.kwargs["ts"],result["ts"])
            await plugin.dispatch(client,team,dict(card,ts=result["ts"]))
            self.assertEqual(client.chat_update.await_args.kwargs["ts"],result["ts"])
            self.assertEqual(client.chat_postMessage.await_count,1)
            client.conversations_open.return_value={"channel":{"id":"DOTHER"}}
            with self.assertRaises(ValueError):
                await plugin.dispatch(client,team,card)
            self.assertEqual(send.await_count,2)

    async def test_interactions(self):
        ack = AsyncMock()
        body = dict(team={"id":team},user={"id":member},channel={"id":channel},message={"ts":"1234567890.123"})
        with patch.object(plugin,"relay",new_callable=AsyncMock) as relay:
            action=dict(action_id="set_approve",value="work:3")
            await plugin._clicked(ack,body,action)
            self.assertEqual(relay.await_args.kwargs["version"],3)
            await plugin._clicked(ack,dict(body,user={"id":"UOTHER"}),action)
            await plugin._clicked(ack,body,dict(action_id="set_open"))
            self.assertEqual(ack.await_count,3)
            self.assertEqual(relay.await_count,1)


if __name__ == "__main__":
    unittest.main()

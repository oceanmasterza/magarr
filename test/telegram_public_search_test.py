"""Offline fixtures against the installed Telethon request types; no account/network."""
import asyncio
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace as Obj
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from telegram_public_search import search_public_posts
from telethon import functions, types, errors


class PublicSearchTests(unittest.IsolatedAsyncioTestCase):
    async def test_premium_error_class_with_forbidden_message_is_explained(self):
        async def client(request):
            if isinstance(request, functions.channels.CheckSearchPostsFloodRequest):
                return types.SearchPostsFlood(10, 10, 100)
            failure = errors.PremiumAccountRequiredError(request=request)
            self.assertEqual(failure.message, 'FORBIDDEN')
            raise failure
        result = await search_public_posts(client, {'query': 'The MagPi'}, lambda m: None)
        self.assertEqual(result['blocked'], 'telegram_public_premium_required')
        self.assertEqual(result['items'], [])

    async def test_exhausted_quota_never_submits_search(self):
        calls = []
        async def client(request):
            calls.append(request)
            return types.SearchPostsFlood(10, 0, 100, wait_till=123)
        result = await search_public_posts(client, {'query': 'Science'}, lambda m: None)
        self.assertEqual(result['blocked'], 'telegram_public_quota_exhausted')
        self.assertEqual(len(calls), 1)
        self.assertIsInstance(calls[0], functions.channels.CheckSearchPostsFloodRequest)

    async def test_free_repeat_no_paid_field_and_real_pagination(self):
        calls = []
        chat = types.Channel(id=123, title='Science', photo=types.ChatPhotoEmpty(), date=datetime.now(timezone.utc), access_hash=987, username='science')
        messages = [Obj(id=i, peer_id=types.PeerChannel(123), date=datetime.now(timezone.utc), message='Science') for i in range(30, 0, -1)]
        async def client(request):
            calls.append(request)
            if isinstance(request, functions.channels.CheckSearchPostsFloodRequest):
                return types.SearchPostsFlood(10, 0, 100, query_is_free=True)
            self.assertIsNone(request.allow_paid_stars)
            self.assertEqual(request.limit, 30)
            return Obj(chats=[chat], messages=messages, next_rate=42)
        result = await search_public_posts(client, {'query': 'Science'}, lambda m: None)
        self.assertEqual(len(result['items']), 30)
        self.assertEqual(result['nextOffset'], {'channelId': '123', 'accessHash': '987', 'messageId': 1, 'rate': 42})
        self.assertEqual(result['items'][0]['postUrl'], 'https://t.me/science/30')
        await search_public_posts(client, {'query': 'Science', 'offset': result['nextOffset']}, lambda m: None)
        self.assertIsInstance(calls[-1].offset_peer, types.InputPeerChannel)
        self.assertEqual(calls[-1].offset_peer.access_hash, 987)

if __name__ == '__main__':
    unittest.main()

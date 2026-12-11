"""Manual, free-only public post discovery. No joins, downloads or paid requests."""
import re


async def search_public_posts(client, payload, media_record):
    from telethon import functions, types, utils, errors
    query = payload['query']
    flood = await client(functions.channels.CheckSearchPostsFloodRequest(query=query))
    quota = {'queryIsFree': bool(flood.query_is_free), 'remaining': flood.remains,
             'totalDaily': flood.total_daily, 'waitTill': flood.wait_till}
    if not flood.query_is_free and flood.remains <= 0:
        return {'ok': True, 'items': [], 'blocked': 'telegram_public_quota_exhausted', 'quota': quota}
    offset = payload.get('offset') or {}
    peer = types.InputPeerEmpty()
    if offset.get('channelId') and offset.get('accessHash'):
        peer = types.InputPeerChannel(int(offset['channelId']), int(offset['accessHash']))
    try:
        # Deliberately omit the optional paid-search authorization field.
        result = await client(functions.channels.SearchPostsRequest(query=query, offset_rate=offset.get('rate', 0),
                             offset_peer=peer, offset_id=offset.get('messageId', 0), limit=30))
    except errors.RPCError as error:
        if isinstance(error, errors.PremiumAccountRequiredError) or getattr(error, 'message', '') == 'PREMIUM_ACCOUNT_REQUIRED':
            return {'ok': True, 'items': [], 'blocked': 'telegram_public_premium_required', 'quota': quota}
        if getattr(error, 'message', '') in ('SEARCH_QUERY_EMPTY', 'QUERY_TOO_SHORT'):
            return {'ok': True, 'items': [], 'blocked': 'telegram_public_query_rejected', 'quota': quota}
        raise
    chats = {chat.id: chat for chat in result.chats}
    items = []
    for message in result.messages:
        channel_id = getattr(message.peer_id, 'channel_id', None)
        chat = chats.get(channel_id)
        username = getattr(chat, 'username', None)
        if not username or not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_]{3,63}', username):
            continue
        channel_id = str(utils.get_peer_id(chat))
        media = media_record(message)
        if media and getattr(chat, 'noforwards', False):
            media['protected'] = True
        items.append({'id': f'{channel_id}:{message.id}', 'channelId': channel_id,
                      'channelTitle': chat.title, 'username': username, 'messageId': message.id,
                      'date': message.date.isoformat() if message.date else None,
                      'caption': (message.message or '')[:2000], 'media': media,
                      'postUrl': f'https://t.me/{username}/{message.id}'})
    next_offset = None
    if len(result.messages) >= 30:
        last = result.messages[-1]
        chat = chats.get(getattr(last.peer_id, 'channel_id', None))
        if chat and getattr(chat, 'access_hash', None) and last.date:
            next_offset = {'channelId': str(chat.id), 'accessHash': str(chat.access_hash),
                           'messageId': last.id, 'rate': getattr(result, 'next_rate', None) or int(last.date.timestamp())}
            if next_offset == offset:
                next_offset = None
    return {'ok': True, 'items': items, 'nextOffset': next_offset, 'quota': quota}

"""Magarr's JSON-stdin Telegram adapter. No YAML, command-line secrets or media execution."""
import asyncio
import json
import os
import sys
from pathlib import Path


def emit(value):
    # One ASCII JSON object per line; the Node side splits on the newline.
    sys.stdout.write(json.dumps(value, ensure_ascii=True) + "\n")
    sys.stdout.flush()


RESUME_STEP = 1024 * 1024


def media_record(message):
    if not message.file:
        return None
    kind = next((name for name in ("voice", "video_note", "sticker", "gif", "video", "audio", "photo", "document") if getattr(message, name, None)), None)
    if not kind:
        return None
    kind = "animation" if kind == "gif" else kind
    extension = (message.file.ext or "").lstrip(".").lower()
    return {"messageId": message.id, "type": kind, "name": message.file.name or f"{kind}-{message.id}{message.file.ext or ''}", "size": message.file.size or 0,
            "extension": extension, "mimeType": message.file.mime_type or "", "date": message.date.isoformat() if message.date else None,
            "caption": (message.message or "")[:2000], "protected": bool(getattr(message, "noforwards", False))}


async def main(payload):
    try:
        from telethon import TelegramClient, errors, utils, types
    except ImportError:
        return {"ok": False, "error": "telegram_dependency_missing"}
    if payload["action"] == "dependency":
        import telethon
        return {"ok": True, "version": telethon.__version__}
    config = payload["credentials"]
    client = TelegramClient(str(Path(payload["privateRoot"]) / "account"), int(config["apiId"]), config["apiHash"],
                            receive_updates=False, request_retries=1, connection_retries=1, flood_sleep_threshold=0, timeout=15)
    await client.connect()
    try:
        action = payload["action"]
        if action == "auth-status":
            return {"ok": True, "authorized": await client.is_user_authorized()}
        if action == "send-code":
            if await client.is_user_authorized():
                return {"ok": True, "authorized": True}
            sent = await client.send_code_request(payload["phone"])
            return {"ok": True, "authorized": False, "phoneCodeHash": sent.phone_code_hash}
        if action == "verify-code":
            try:
                await client.sign_in(phone=payload["phone"], code=payload["code"], phone_code_hash=payload["phoneCodeHash"])
            except errors.SessionPasswordNeededError:
                return {"ok": True, "authorized": False, "passwordRequired": True}
            return {"ok": True, "authorized": await client.is_user_authorized()}
        if action == "verify-password":
            await client.sign_in(password=payload["password"])
            return {"ok": True, "authorized": await client.is_user_authorized()}
        if not await client.is_user_authorized():
            return {"ok": False, "error": "telegram_login_required"}
        if action == "public-search":
            from telegram_public_search import search_public_posts
            return await search_public_posts(client, payload, media_record)
        if action == "dialogs":
            result = []
            from datetime import datetime, timezone
            cursor = payload.get("cursor")
            options = {}
            if cursor:
                options = dict(offset_date=datetime.fromtimestamp(cursor["date"], timezone.utc),
                               offset_id=cursor["message"],
                               offset_peer=await client.get_input_entity(cursor["peer"]),
                               ignore_pinned=True)
            next_page = None
            scanned = 0
            async for dialog in client.iter_dialogs(limit=501, **options):
                scanned += 1
                if scanned > 500:
                    break
                if dialog.message and dialog.message.date:
                    next_page = dict(date=int(dialog.message.date.timestamp()), message=dialog.message.id, peer=dialog.id)
                if dialog.is_channel or dialog.is_group:
                    result.append({"id": str(dialog.id), "title": dialog.title, "username": getattr(dialog.entity, "username", None)})
            return {"ok": True, "items": result, "limited": scanned > 500,
                    "nextPage": next_page if scanned > 500 else None}
        channel = payload["channel"]
        if isinstance(channel, str) and channel.lstrip("-").isdigit():
            channel = int(channel)
        try:
            entity = await client.get_entity(channel)
        except (ValueError, TypeError):
            # Telethon raises ValueError for an unknown name or an ID this account has never seen.
            return {"ok": False, "error": "telegram_channel_not_found"}
        if action == "resolve":
            if not hasattr(entity, "title") or (payload.get("broadcastOnly") and not getattr(entity, "broadcast", False)):
                return {"ok": False, "error": "telegram_channel_required"}
            latest = await client.get_messages(entity, limit=1)
            return {"ok": True, "id": str(utils.get_peer_id(entity)), "title": entity.title, "username": getattr(entity, "username", None), "latestId": latest[0].id if latest else 0}
        if action == "history":
            messages = await client.get_messages(entity, limit=100, filter=types.InputMessagesFilterDocument, offset_id=int(payload.get("offsetId", 0)))
            return {"ok": True, "items": [record for message in messages if (record := media_record(message))],
                    "nextOffset": min((m.id for m in messages), default=0), "complete": len(messages) < 100}
        if action == "new":
            messages = [m async for m in client.iter_messages(entity, min_id=int(payload["minId"]), reverse=True, limit=100)]
            return {"ok": True, "items": [record for message in messages if (record := media_record(message))],
                    "lastSeenId": max((m.id for m in messages), default=int(payload["minId"])), "more": len(messages) == 100}
        if action == "download":
            message = await client.get_messages(entity, ids=int(payload["messageId"]))
            if not message or not message.file:
                return {"ok": False, "error": "telegram_media_unavailable"}
            if getattr(message, "noforwards", False) or getattr(entity, "noforwards", False):
                return {"ok": False, "error": "telegram_protected_content"}
            if message.file.size != payload["expectedSize"]:
                return {"ok": False, "error": "telegram_media_changed"}
            destination = Path(payload["destination"])
            expected = int(payload["expectedSize"])
            resuming = bool(payload.get("resume")) and destination.is_file()
            offset = 0
            if resuming:
                held = destination.stat().st_size
                if held > expected:
                    return {"ok": False, "error": "telegram_partial_invalid"}
                # Telegram accepts file offsets on fixed boundaries; drop the unaligned tail and refetch it.
                offset = held - held % RESUME_STEP
            elif destination.exists():
                return {"ok": False, "error": "telegram_destination_exists"}
            last = 0
            async def progress(current, total):
                nonlocal last
                now = asyncio.get_running_loop().time()
                if now - last > 1 or current == total:
                    emit({"progress": True, "bytes": current, "total": total})
                    last = now
            if resuming:
                # Only Magarr's own partial is reopened; it continues from the last whole boundary.
                with open(destination, "r+b") as stream:
                    stream.truncate(offset)
                    stream.seek(offset)
                    current = offset
                    emit({"progress": True, "bytes": current, "total": expected})
                    async for chunk in client.iter_download(message.media, offset=offset):
                        stream.write(chunk)
                        current += len(chunk)
                        await progress(current, expected)
            else:
                # Exclusive creation; no existing partial, final, library or original file is overwritten.
                with open(destination, "xb") as stream:
                    await client.download_media(message, file=stream, progress_callback=progress)
            return {"ok": True, "size": destination.stat().st_size, "resumedFrom": offset}
        return {"ok": False, "error": "telegram_unknown_action"}
    except errors.FloodWaitError as error:
        return {"ok": False, "error": "telegram_flood_wait", "retryAfter": max(1, error.seconds)}
    except errors.PhoneCodeInvalidError:
        return {"ok": False, "error": "telegram_invalid_code"}
    except errors.PhoneCodeExpiredError:
        return {"ok": False, "error": "telegram_code_expired"}
    except errors.PasswordHashInvalidError:
        return {"ok": False, "error": "telegram_invalid_password"}
    except errors.ApiIdInvalidError:
        return {"ok": False, "error": "telegram_invalid_api_credentials"}
    except (errors.PhoneNumberInvalidError, errors.PhoneNumberBannedError):
        return {"ok": False, "error": "telegram_invalid_phone"}
    except (errors.PhoneNumberFloodError, errors.PhonePasswordFloodError):
        return {"ok": False, "error": "telegram_too_many_attempts"}
    except (errors.AuthKeyUnregisteredError, errors.SessionRevokedError, errors.SessionExpiredError,
            errors.UserDeactivatedError, errors.UserDeactivatedBanError, errors.AuthKeyDuplicatedError):
        return {"ok": False, "error": "telegram_login_required"}
    except errors.ChannelPrivateError:
        return {"ok": False, "error": "telegram_channel_private"}
    except (errors.UsernameNotOccupiedError, errors.UsernameInvalidError, errors.ChannelInvalidError, errors.PeerIdInvalidError):
        return {"ok": False, "error": "telegram_channel_not_found"}
    except errors.RPCError as error:
        if payload['action'] == 'public-search' and (isinstance(error, errors.PremiumAccountRequiredError) or getattr(error, 'message', '') == 'PREMIUM_ACCOUNT_REQUIRED'):
            return {'ok': True, 'items': [], 'blocked': 'telegram_public_premium_required', 'quota': None}
        return {"ok": False, "error": "telegram_request_rejected"}
    finally:
        await client.disconnect()


def failure_code(error):
    """Name the reason without echoing exception text, which may hold paths or account details."""
    import sqlite3
    if isinstance(error, sqlite3.Error):
        return "telegram_session_unavailable"
    if isinstance(error, FileExistsError):
        return "telegram_destination_exists"
    if isinstance(error, (ConnectionError, TimeoutError, asyncio.TimeoutError)):
        return "telegram_connection_failed"
    if isinstance(error, OSError):
        return "telegram_storage_failed" if getattr(error, "filename", None) else "telegram_connection_failed"
    if isinstance(error, (KeyError, ValueError, TypeError)):
        return "telegram_invalid_request"
    return "telegram_bridge_failed"


if __name__ == "__main__":
    try:
        # Node always writes UTF-8; the console code page must not decide how names and passwords are read.
        raw = sys.stdin.buffer.read(1000001)
        if len(raw) > 1000000:
            raise ValueError("request too large")
        request = json.loads(raw.decode("utf-8"))
        if not isinstance(request, dict) or not isinstance(request.get("action"), str):
            raise ValueError("request must be an object with an action")
    except Exception:
        emit({"ok": False, "error": "telegram_invalid_request"})
        sys.exit(0)
    try:
        emit(asyncio.run(main(request)))
    except Exception as error:
        sys.stderr.write(type(error).__name__ + "\n")
        emit({"ok": False, "error": failure_code(error)})

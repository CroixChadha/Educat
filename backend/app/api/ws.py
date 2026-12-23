from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.reminders.scheduler import event_broadcaster

router = APIRouter(tags=["events"])


@router.websocket("/ws/events")
async def ws_global_events(websocket: WebSocket) -> None:
    await event_broadcaster.connect(websocket)
    try:
        while True:
            text = await websocket.receive_text()
            if text.strip().lower() == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        await event_broadcaster.disconnect(websocket)
    except Exception:
        await event_broadcaster.disconnect(websocket)

// B4: the room SDK bound to the mic's room step. Loaded ONLY by a dynamic
// import() from ./mic-transport at the click, so the SDK (large, and full of
// its vendor's names) stays out of the page's chunks, like
// components/live-test/connect-test-room.ts.
import { Room, RoomEvent, Track } from "livekit-client";

import { joinMicRoom, type MicRoomSdk } from "./mic-room-core";
import type { MicRoomJoin } from "./mic-transport";

const SDK = { Room, RoomEvent, Track } as unknown as MicRoomSdk;

export const joinMicRoomWithSdk: MicRoomJoin = (token, listeners) => joinMicRoom(SDK, token, listeners);

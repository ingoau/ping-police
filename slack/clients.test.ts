import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
  vi,
} from "bun:test";
import { createSelfbotSocket } from "./clients";

class FakeSocket extends EventTarget {
  readyState: number = WebSocket.CONNECTING;
  send = mock((_data: string) => {});
  terminate = mock(() => {});

  open() {
    this.readyState = WebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  close() {
    this.readyState = WebSocket.CLOSED;
    this.dispatchEvent(new Event("close"));
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  createSelfbotSocket(
    () => {},
    () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  );
  return { sockets, first: sockets[0]! };
}

describe("selfbot connection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("traffic defers the idle ping and a pong keeps the socket alive", () => {
    const { sockets, first } = setup();
    first.open();
    vi.advanceTimersByTime(25_000);
    first.dispatchEvent(
      new MessageEvent("message", { data: '{"type":"message"}' }),
    );
    vi.advanceTimersByTime(29_999);
    expect(first.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(JSON.parse(first.send.mock.calls[0]![0])).toEqual({
      type: "ping",
      id: 1,
    });

    vi.advanceTimersByTime(10_000);
    first.dispatchEvent(
      new MessageEvent("message", { data: '{"type":"pong","reply_to":1}' }),
    );
    vi.advanceTimersByTime(30_000);
    expect(JSON.parse(first.send.mock.calls[1]![0])).toEqual({
      type: "ping",
      id: 2,
    });
    expect(first.terminate).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
  });

  test("a silent socket is replaced even if close never arrives", () => {
    const { sockets, first } = setup();
    first.open();
    vi.advanceTimersByTime(45_000);
    expect(first.terminate).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();

    first.close();
    vi.advanceTimersByTime(30_000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.send).toHaveBeenCalledTimes(1);
  });

  test("close cancels a pending heartbeat timeout", () => {
    const { sockets, first } = setup();
    first.open();
    vi.advanceTimersByTime(30_000);
    first.close();
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open();
    vi.advanceTimersByTime(15_000);
    expect(sockets).toHaveLength(2);
    expect(first.terminate).not.toHaveBeenCalled();
  });

  test("a failed ping and subsequent error schedule only one retry", () => {
    const { sockets, first } = setup();
    first.open();
    first.send.mockImplementation(() => {
      throw new Error("disconnected");
    });
    vi.advanceTimersByTime(30_000);
    first.dispatchEvent(new Event("error"));
    vi.advanceTimersByTime(1_000);
    expect(first.terminate).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
  });

  test("stalled handshakes back off until the socket opens", () => {
    const { sockets, first } = setup();
    vi.advanceTimersByTime(16_000);
    expect(first.terminate).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(16_999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.open();
    sockets[2]!.dispatchEvent(new Event("error"));
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(4);
  });
});

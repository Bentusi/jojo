import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Box, Text, useApp, useCursor, useInput, usePaste, useWindowSize } from 'ink';
import type { JojoStore } from '../store.ts';
import type { InputBridge } from '../input/mouse.ts';
import { buildView } from './view.ts';
import { dispatchMouse } from './mouse.ts';
import type { Span } from './spans.ts';

function SpanText({ span }: { span: Span }): React.ReactElement {
  const s = span.style;
  if (!s || Object.keys(s).length === 0) return <Text>{span.text}</Text>;
  return (
    <Text
      color={s.color}
      backgroundColor={s.bg}
      bold={s.bold}
      dimColor={s.dim}
      italic={s.italic}
      underline={s.underline}
      inverse={s.inverse}
      strikethrough={s.strikethrough}
    >
      {span.text}
    </Text>
  );
}

function ViewLine({ spans }: { spans: Span[] }): React.ReactElement {
  return (
    <Text wrap="truncate-end">
      {spans.map((sp, i) => (
        <SpanText key={i} span={sp} />
      ))}
    </Text>
  );
}

export interface AppProps {
  store: JojoStore;
  bridge: InputBridge;
}

export function App({ store, bridge }: AppProps): React.ReactElement {
  const version = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { columns, rows } = useWindowSize();
  const { exit } = useApp();
  const { setCursorPosition } = useCursor();
  const [tick, setTick] = useState(0);
  const sizeRef = useRef({ cols: columns, rows });
  sizeRef.current = { cols: columns, rows };

  useEffect(() => {
    store.setViewport(rows, columns);
  }, [rows, columns, store]);

  useEffect(() => {
    store.setExitHandler(() => {
      try {
        exit();
      } catch {
        process.exit(0);
      }
    });
    return () => {
      store.exitHandler = null;
    };
  }, [exit, store]);

  useEffect(() => {
    bridge.enableMouse();
    const onMouse = (ev: Parameters<typeof dispatchMouse>[1]) => {
      dispatchMouse(store, ev, sizeRef.current.cols, sizeRef.current.rows);
    };
    bridge.mouse.on('mouse', onMouse);
    return () => {
      bridge.mouse.off('mouse', onMouse);
      bridge.disableMouse();
    };
  }, [bridge, store]);

  useEffect(() => {
    const shouldTick = () =>
      (store.mode === 'welcome' && !store.overlay) || Boolean(store.activeClock) || Boolean(store.busy);
    const id = setInterval(() => {
      if (shouldTick()) setTick((t) => t + 1);
    }, 150);
    return () => clearInterval(id);
  }, [store]);

  useInput((input, key) => {
    store.handleKey(input, key as unknown as import('../input/keys.ts').InkKey);
  });

  usePaste((text) => {
    store.handlePaste(text);
  });

  const view = useMemo(
    () => buildView(store, columns, rows, tick),
    // version is the store change token; tick drives welcome animation and live clocks
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, columns, rows, tick],
  );
  // Anchor the real terminal cursor to the editable cursor cell so IME
  // candidate windows and preedit text appear next to the cursor.
  setCursorPosition(view.cursor);

  return (
    <Box flexDirection="column" width={columns} height={rows}>
      {view.lines.map((line, i) => (
        <ViewLine key={i} spans={line} />
      ))}
    </Box>
  );
}

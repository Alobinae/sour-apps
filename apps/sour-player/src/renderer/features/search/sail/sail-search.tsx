import { Modal } from '@mantine/core';
import { getHotkeyHandler } from '@mantine/hooks';
import { openModal } from '@mantine/modals';
import { Command } from 'cmdk';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import styles from './sail-search.module.css';

import { isServerLock } from '/@/renderer/features/action-required/utils/window-properties';
import {
    matches,
    type SailAction,
    useSailCommands,
    useSailPlaces,
} from '/@/renderer/features/search/sail/sail-actions';
import { quiet, Rows, Section, Tiles } from '/@/renderer/features/search/sail/sail-parts';
import { SailResults, type Scope } from '/@/renderer/features/search/sail/sail-results';
import { ServerList } from '/@/renderer/features/servers/components/server-list';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAuthStoreActions,
    useCurrentServer,
    useHotkeySettings,
    useServerList,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { withPhysicalKeys } from '/@/shared/utils/hotkeys';

interface SailSearchProps {
    modalProps: {
        handlers: { close: () => void };
        opened: boolean;
    };
}

// the sheet drops a little from under the mast while it fades in (html.sour-calm: the fade only, see the CSS)
const DROP = {
    in: { opacity: 1, transform: 'translateY(0)' },
    out: { opacity: 0, transform: 'translateY(-14px)' },
    transitionProperty: 'opacity, transform',
};

// (0.17) The search pop-up of the Sail look on computers (Ctrl+K, the search pill in the mast): a wide sheet
// under the mast with one big field, the app's places as tiles, the commands as rows, and results that show
// by themselves while typing. The older looks keep their own list (components/command-palette.tsx).
export const SailSearch = ({ modalProps }: SailSearchProps) => (
    <Modal
        centered={false}
        classNames={{
            body: styles.body,
            content: styles.sheet,
            overlay: styles.overlay,
        }}
        // (Escape is handled by the sheet: it steps back out of the server list first)
        closeOnEscape={false}
        onClose={modalProps.handlers.close}
        opened={modalProps.opened}
        overlayProps={{ backgroundOpacity: 0.3, blur: 0 }}
        padding={0}
        transitionProps={{
            duration: 200,
            exitDuration: 160,
            timingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
            transition: DROP,
        }}
        withCloseButton={false}
        xOffset={24}
        yOffset={64}
    >
        {/* mounted only while the pop-up shows, so every opening starts empty */}
        <Sheet close={modalProps.handlers.close} />
    </Modal>
);

const SCOPES: { label: string; value: Scope }[] = [
    { label: 'All', value: 'all' },
    { label: 'Songs', value: 'songs' },
    { label: 'Albums', value: 'albums' },
    { label: 'Artists', value: 'artists' },
    { label: 'Playlists', value: 'playlists' },
];

const Sheet = ({ close }: { close: () => void }) => {
    const [typed, setTyped] = useState('');
    const [scope, setScope] = useState<Scope>('all');
    const [value, setValue] = useState('');
    const [servers, setServers] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    // Who put the selection where it is. cmdk re-selects a row by itself on every keystroke, so the
    // results only keep a selection the person made: with the arrows, or by moving the pointer.
    // Typing or another chip starts over.
    const movedRef = useRef(false);
    // an arrow key is held down: a selection change now is the person's
    const steppingRef = useRef(false);
    // where the pointer last was over the list (rows sliding under a still pointer are not a choice)
    const pointerRef = useRef<null | { x: number; y: number }>(null);
    // where the pointer was before its newest move, anywhere in the window: a pointer coming in from outside
    // the list counts at once, a first "move" that is only rows appearing under a resting pointer does not
    const beforeRef = useRef<{
        now: null | { x: number; y: number };
        was: null | { x: number; y: number };
    }>({
        now: null,
        was: null,
    });
    const hotkey = useHotkeySettings().bindings.globalSearch?.hotkey;

    const q = typed.trim();
    // (the same wait as the older list before the library is asked)
    const [debounced] = useDebouncedValue(q, 400);
    const term = useDeferredValue(debounced ?? '');

    const focusField = () => inputRef.current?.focus();

    const type = (text: string) => {
        movedRef.current = false;
        steppingRef.current = false;
        setTyped(text);
    };

    const openServers = () => {
        setServers(true);
        type('');
        focusField();
    };

    const leaveServers = () => {
        setServers(false);
        type('');
        focusField();
    };

    const places = useSailPlaces();
    const commands = useSailCommands(places, openServers);

    const act = (action: SailAction) => {
        if (!action.stay) close();
        action.run();
    };

    // Keys for the whole pop-up, wherever the focus is: Escape steps back or closes, the search shortcut
    // closes, and typing or the arrows always land in the field.
    useEffect(() => {
        const onHotkey = hotkey ? getHotkeyHandler(withPhysicalKeys([[hotkey, close]])) : null;

        const onKey = (event: KeyboardEvent) => {
            if (event.isComposing) return;

            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (servers) {
                    setServers(false);
                    movedRef.current = false;
                    setTyped('');
                    inputRef.current?.focus();
                } else {
                    close();
                }
                return;
            }

            onHotkey?.(event);
            if (event.defaultPrevented) {
                event.stopPropagation();
                return;
            }

            // (the keys cmdk moves the selection with; any other key ends it, should a key-up get lost)
            steppingRef.current = ['ArrowDown', 'ArrowUp', 'End', 'Home'].includes(event.key);

            const input = inputRef.current;
            const target = event.target as HTMLElement | null;
            if (!input || target === input) return;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;

            const letter =
                event.key.length === 1 &&
                event.key !== ' ' &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey;
            const moves =
                event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Backspace';
            if (letter || moves) input.focus();
        };

        const onKeyUp = () => {
            steppingRef.current = false;
        };

        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKeyUp, true);
        window.addEventListener('blur', onKeyUp);
        const onPointer = (event: PointerEvent) => {
            beforeRef.current = {
                now: { x: event.clientX, y: event.clientY },
                was: beforeRef.current.now,
            };
        };
        window.addEventListener('pointermove', onPointer, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('keyup', onKeyUp, true);
            window.removeEventListener('blur', onKeyUp);
            window.removeEventListener('pointermove', onPointer, true);
        };
    }, [close, hotkey, servers]);

    return (
        <Command
            className={styles.root}
            label="Search"
            onValueChange={(next) => {
                if (steppingRef.current) movedRef.current = true;
                setValue(next);
            }}
            shouldFilter={false}
            value={value}
            // (Ctrl+K is the search shortcut here, not "one up")
            vimBindings={false}
        >
            <div className={styles.top}>
                <div className={styles.field} onClick={focusField}>
                    <Icon className={styles.fieldIcon} icon="search" size={20} />
                    <Command.Input
                        className={styles.input}
                        data-autofocus
                        onValueChange={type}
                        placeholder={
                            servers ? 'Which server?' : 'Search your music, places and commands'
                        }
                        ref={inputRef}
                        spellCheck={false}
                        value={typed}
                    />
                    {typed && (
                        <button
                            aria-label="Clear the search"
                            className={styles.clear}
                            onClick={() => {
                                type('');
                                focusField();
                            }}
                            type="button"
                            {...quiet}
                        >
                            <Icon icon="x" size={14} />
                        </button>
                    )}
                    <kbd className={styles.kbd}>Esc</kbd>
                </div>
                {servers ? (
                    <div className={styles.chips}>
                        <button
                            className={styles.chip}
                            onClick={leaveServers}
                            type="button"
                            {...quiet}
                        >
                            <Icon icon="arrowLeft" size={14} />
                            Back
                        </button>
                        <span className={styles.crumb}>Server</span>
                    </div>
                ) : (
                    <div aria-label="Show" className={styles.chips} role="group">
                        {SCOPES.map((chip) => (
                            <button
                                aria-pressed={scope === chip.value}
                                className={styles.chip}
                                key={chip.value}
                                onClick={() => {
                                    movedRef.current = false;
                                    setScope(chip.value);
                                }}
                                type="button"
                                {...quiet}
                            >
                                {chip.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <Command.List
                className={styles.list}
                label="Results"
                onMouseDown={(event) => {
                    // a click on a result leaves the cursor in the field (the scrollbars still work)
                    const target = event.target as HTMLElement;
                    if (target.closest('[cmdk-item], button')) event.preventDefault();
                }}
                onPointerMoveCapture={(event) => {
                    // only a pointer that really moved onto a row chooses it
                    const last = pointerRef.current ?? beforeRef.current.was;
                    pointerRef.current = { x: event.clientX, y: event.clientY };
                    if (!last || (last.x === event.clientX && last.y === event.clientY)) {
                        // rows that slid under a still pointer (some engines report that as a move): kept
                        // from cmdk, which would select the row
                        event.stopPropagation();
                        return;
                    }
                    const target = event.target as HTMLElement;
                    if (target.closest('[cmdk-item]:not([data-disabled="true"])')) {
                        movedRef.current = true;
                    }
                }}
            >
                {servers ? (
                    <Servers close={close} q={q} />
                ) : q ? (
                    <SailResults
                        act={act}
                        close={close}
                        commands={commands}
                        movedRef={movedRef}
                        places={places}
                        q={q}
                        scope={scope}
                        select={setValue}
                        selected={value}
                        term={term}
                    />
                ) : (
                    <>
                        <Section title="Jump to">
                            <Tiles act={act} places={places} />
                        </Section>
                        <Section title="Do">
                            <Rows act={act} commands={commands} />
                        </Section>
                    </>
                )}
            </Command.List>
        </Command>
    );
};

// ---------- the servers (the "Server" row opens this list inside the pop-up) ----------
const Servers = ({ close, q }: { close: () => void; q: string }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const serverList = useServerList();
    const current = useCurrentServer();
    const { setCurrentServer } = useAuthStoreActions();

    const servers: SailAction[] = Object.values(serverList).map((server) => ({
        hint: server.id === current?.id ? 'You are here' : undefined,
        icon: 'server',
        id: `server-${server.id}`,
        label: server.name,
        pixel: 'cloud',
        run: () => {
            navigate(AppRoute.HOME);
            setCurrentServer(server);
        },
    }));

    const manage: SailAction[] = isServerLock()
        ? []
        : [
              {
                  hint: 'Add, change or remove',
                  icon: 'settings',
                  id: 'manage-servers',
                  keywords: 'add edit remove',
                  label: t('page.appMenu.manageServers'),
                  run: () =>
                      openModal({
                          children: <ServerList />,
                          title: t('page.appMenu.manageServers'),
                      }),
              },
          ];

    const shown = [...servers, ...manage].filter((action) => !q || matches(action, q));
    const act = (action: SailAction) => {
        close();
        action.run();
    };

    if (!shown.length) return <p className={styles.nothing}>No server with that name.</p>;

    return (
        <Section title={t('page.appMenu.selectServer')}>
            <Rows act={act} commands={shown} />
        </Section>
    );
};

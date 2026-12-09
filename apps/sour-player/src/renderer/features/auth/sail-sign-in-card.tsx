import type { ReactNode } from 'react';

import clsx from 'clsx';

import styles from '/@/renderer/features/auth/auth-sail.module.css';
import { CITRUS } from '/@/shared/citrus';

interface SailSignInCardProps {
    children: ReactNode;
    text?: ReactNode;
    title: string;
    // the add-a-server form: room for two boxes side by side
    wide?: boolean;
}

// (0.17) The sign-in screens' card in Sail: the lemon, a title, then the screen's own form. The page around it
// scrolls when the card is taller than the window; on phones the form sits straight on the page.
export const SailSignInCard = ({ children, text, title, wide }: SailSignInCardProps) => (
    <div className={clsx(styles.tokens, styles.signin)}>
        <section
            aria-labelledby="sour-sign-in-title"
            className={clsx(styles.signinCard, wide && styles.wide)}
        >
            <header className={styles.signinHead}>
                <span aria-hidden className={styles.signinMark}>
                    {/* the lemon of the start-up splash (a drawing would take the accent colour) */}
                    {CITRUS ? '\u{1F34A}' : '\u{1F34B}'}
                </span>
                <h1 className={styles.signinTitle} id="sour-sign-in-title">
                    {title}
                </h1>
                {text && <p className={styles.text}>{text}</p>}
            </header>
            {/* one block, so a form made of several parts gets no gaps between them */}
            <div className={styles.signinBody}>{children}</div>
        </section>
    </div>
);

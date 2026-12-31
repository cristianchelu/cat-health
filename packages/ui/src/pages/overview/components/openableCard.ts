import type * as React from 'react';

/** What makes a whole card a button, for the pointer and the keyboard. */
export function openableCard(onOpen: () => void): React.ComponentProps<'div'> {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onOpen();
    },
  };
}

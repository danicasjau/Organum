import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as ContextMenuPrimitive from '@radix-ui/react-context-menu';
import type { ReactNode } from 'react';
import { cn } from '../_internal/cn';
import { Button } from '../Button/Button';
import { Icon } from '../Icon/Icon';
import './MenuBar.css';

export interface MenuEntry {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  separator?: boolean;
  /** A title over the next entries (not clickable). */
  heading?: boolean;
  /** Shown as a choice with a tick (menuitemradio when `radio` is set). */
  checked?: boolean;
  radio?: boolean;
  onSelect?: () => void;
}

export interface MenuBarMenu {
  id: string;
  label: string;
  items: ReadonlyArray<MenuEntry>;
}

export function MenuBar({
  menus,
  className,
}: {
  menus: ReadonlyArray<MenuBarMenu>;
  className?: string;
}) {
  return (
    <nav data-ui="menu-bar" aria-label="Application menu" className={cn('org-menubar', className)}>
      {menus.map((menu) => (
        <DropdownMenu.Root key={menu.id}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="org-menubar__trigger">
              {menu.label}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={2} className="org-menu__content">
              {menu.items.map((item) =>
                item.separator ? (
                  <DropdownMenu.Separator key={item.id} className="org-menu__sep" />
                ) : (
                  <DropdownMenu.Item
                    key={item.id}
                    disabled={item.disabled}
                    className="org-menu__item"
                    onSelect={item.onSelect}
                  >
                    <span>{item.label}</span>
                    {item.shortcut && <span className="org-menu__shortcut">{item.shortcut}</span>}
                  </DropdownMenu.Item>
                ),
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ))}
    </nav>
  );
}

function MenuEntries({ items }: { items: ReadonlyArray<MenuEntry> }) {
  return items.map((item) => {
    if (item.separator) return <DropdownMenu.Separator key={item.id} className="org-menu__sep" />;
    if (item.heading) {
      return (
        <DropdownMenu.Label key={item.id} className="org-menu__heading">
          {item.label}
        </DropdownMenu.Label>
      );
    }
    if (item.checked !== undefined) {
      return (
        <DropdownMenu.CheckboxItem
          key={item.id}
          role={item.radio ? 'menuitemradio' : 'menuitemcheckbox'}
          checked={item.checked}
          disabled={item.disabled}
          className="org-menu__item org-menu__item--check"
          onSelect={item.onSelect}
        >
          <span className="org-menu__tick" aria-hidden="true">
            <DropdownMenu.ItemIndicator>
              <Icon name="check" size="sm" />
            </DropdownMenu.ItemIndicator>
          </span>
          <span className="org-menu__grow">{item.label}</span>
        </DropdownMenu.CheckboxItem>
      );
    }
    return (
      <DropdownMenu.Item
        key={item.id}
        disabled={item.disabled}
        className="org-menu__item"
        onSelect={item.onSelect}
      >
        <span>{item.label}</span>
      </DropdownMenu.Item>
    );
  });
}

/** Three-dot button that opens a menu. */
export function MenuButton({
  label,
  items,
  title = 'Options',
}: {
  label: string;
  items: ReadonlyArray<MenuEntry>;
  title?: string;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button size="sm" variant="icon" aria-label={label} title={title}>
          <Icon name="more" size="sm" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={2} className="org-menu__content">
          <MenuEntries items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ContextMenu({
  children,
  items,
}: {
  children: ReactNode;
  items: ReadonlyArray<MenuEntry>;
}) {
  if (items.length === 0) return <>{children}</>;
  return (
    <ContextMenuPrimitive.Root>
      <ContextMenuPrimitive.Trigger asChild>{children}</ContextMenuPrimitive.Trigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content className="org-menu__content">
          {items.map((item) =>
            item.separator ? (
              <ContextMenuPrimitive.Separator key={item.id} className="org-menu__sep" />
            ) : (
              <ContextMenuPrimitive.Item
                key={item.id}
                disabled={item.disabled}
                className="org-menu__item"
                onSelect={item.onSelect}
              >
                <span>{item.label}</span>
                {item.shortcut && <span className="org-menu__shortcut">{item.shortcut}</span>}
              </ContextMenuPrimitive.Item>
            ),
          )}
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  );
}

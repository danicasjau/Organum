import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, DatePicker, Inline, Select, Stack, Text, TextField } from '../../components/ui';
import { money, v04, type CostItem } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { canSeeCosts } from '../main/MainShell';
import { emptyItem } from './costModel';
import './EntityCost.css';
import { parseAmount } from './FinancingSpending';

const NONE = '';
const NEW = '__new__';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The price a person edits: the amount, or the monthly cost of a periodical cost. */
export function priceOf(item: CostItem): number {
  return item.type === 'periodical' ? item.monthly : item.amount;
}

/**
 * Budget choices made while creating or editing an entity. Nothing is saved until `apply`,
 * which runs after the entity itself was saved (a new entity has no id before that).
 */
export function useEntityCost(project: string | null, entityId: string | null, open: boolean) {
  const queryClient = useQueryClient();
  // People without Cost Control never ask for it (the server would refuse).
  const allowed = useAuthStore((s) => canSeeCosts(s.auth));
  const scopes = useQuery({
    queryKey: ['cost', 'scopes'],
    queryFn: () => v04.costScopes(),
    enabled: open && allowed && Boolean(project),
    retry: false,
  });
  // Only studios where this person may write costs in the Budget tab.
  const writable = (scopes.data ?? []).filter(
    (s) => s.project_uuid === project && s.can_write && !s.denied_tabs.includes('spending'),
  );
  const [studio, setStudio] = useState('');
  const [choice, setChoice] = useState(NONE);
  const [name, setName] = useState('');
  const [date, setDate] = useState(today());
  const [price, setPrice] = useState('');
  const [removed, setRemoved] = useState<string[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setChoice(NONE);
    setName('');
    setDate(today());
    setPrice('');
    setRemoved([]);
    setPrices({});
  }, [open, entityId]);
  const scopeId = writable.some((s) => s.studio_id === studio)
    ? studio
    : (writable[0]?.studio_id ?? '');
  const items = useQuery({
    queryKey: ['cost', 'items', project, scopeId, false],
    queryFn: () => v04.costItems(project ?? '', scopeId, false),
    enabled: open && Boolean(project && scopeId),
  });
  const bound = useQuery({
    queryKey: ['cost', 'entity', project, entityId],
    queryFn: () => v04.entityCosts(project ?? '', entityId ?? ''),
    enabled: open && Boolean(project && entityId) && writable.length > 0,
    retry: false,
  });
  const linked = (bound.data ?? []).flatMap((g) =>
    g.items.map((item) => ({
      item,
      studio_id: g.studio_id,
      studio_name: g.studio_name,
      can_write: g.can_write,
    })),
  );
  const invalid = [price, ...Object.values(prices)].some((x) => Number.isNaN(parseAmount(x)));

  const apply = async (entity: string, entityName: string) => {
    if (!project) return;
    for (const l of linked) {
      if (!l.can_write) continue;
      const p = l.studio_id;
      if (removed.includes(l.item.id)) {
        await v04.unbindEntity(project, p, l.item.id, entity);
        continue;
      }
      const next = parseAmount(prices[l.item.id] ?? '');
      if (next !== null && !Number.isNaN(next) && next !== priceOf(l.item)) {
        await v04.bindEntity(project, p, l.item.id, { entity_id: entity, price: next });
      }
    }
    const value = parseAmount(price);
    const given = value === null || Number.isNaN(value) ? null : value;
    if (choice === NEW && scopeId) {
      await v04.saveItem(project, scopeId, null, {
        ...emptyItem(date),
        name: name.trim() || entityName,
        amount: given ?? 0,
        entities: [entity],
      });
    } else if (choice && scopeId) {
      await v04.bindEntity(project, scopeId, choice, { entity_id: entity, price: given });
    }
    await queryClient.invalidateQueries({ queryKey: ['cost'] });
  };

  return {
    available: writable.length > 0,
    writable,
    scopeId,
    setStudio,
    choice,
    setChoice,
    name,
    setName,
    date,
    setDate,
    price,
    setPrice,
    items: (items.data ?? []).filter((i) => !linked.some((l) => l.item.id === i.id)),
    linked,
    removed,
    setRemoved,
    prices,
    setPrices,
    invalid,
    apply,
  };
}

export type EntityCostState = ReturnType<typeof useEntityCost>;

/** The "Budget" part of the entity dialogs. Shows nothing to people who cannot edit costs. */
export function EntityCostFields({
  cost,
  entityName,
}: {
  cost: EntityCostState;
  entityName: string;
}) {
  if (!cost.available) return null;
  const chosen = cost.items.find((i) => i.id === cost.choice);
  return (
    <Stack gap="1" className="org-entity-cost">
      <Text size="sm" variant="accent">
        Budget
      </Text>
      {cost.linked.length > 0 && (
        <ul className="org-entity-cost__list" aria-label="Costs of this entity">
          {cost.linked.map((l) => {
            const gone = cost.removed.includes(l.item.id);
            return (
              <li key={l.item.id} data-removed={gone || undefined}>
                <span>
                  {l.item.name}
                  {cost.writable.length > 1 ? ` · ${l.studio_name}` : ''}
                  {l.item.type === 'periodical' ? ' (per month)' : ''}
                </span>
                <TextField
                  aria-label={`Price of ${l.item.name}`}
                  inputMode="decimal"
                  disabled={gone || !l.can_write}
                  placeholder={String(priceOf(l.item))}
                  value={cost.prices[l.item.id] ?? ''}
                  onChange={(e) => cost.setPrices({ ...cost.prices, [l.item.id]: e.target.value })}
                />
                <Button
                  size="sm"
                  disabled={!l.can_write}
                  onClick={() =>
                    cost.setRemoved(
                      gone
                        ? cost.removed.filter((x) => x !== l.item.id)
                        : [...cost.removed, l.item.id],
                    )
                  }
                >
                  {gone ? 'Keep' : 'Remove'}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="org-edialog__row">
        <Text size="sm">Cost</Text>
        <Inline gap="1">
          {cost.writable.length > 1 && (
            <Select
              ariaLabel="Cost studio"
              value={cost.scopeId}
              options={cost.writable.map((s) => ({ value: s.studio_id, label: s.studio_name }))}
              onChange={(v) => {
                cost.setStudio(v);
                cost.setChoice(NONE);
              }}
            />
          )}
          <Select
            ariaLabel="Bind to a cost"
            value={cost.choice}
            options={[
              { value: NONE, label: 'No new cost' },
              { value: NEW, label: 'Create a new cost…' },
              ...cost.items.map((i) => ({
                value: i.id,
                label: `${i.name} · ${money(priceOf(i))}${i.type === 'periodical' ? '/month' : ''}`,
              })),
            ]}
            onChange={cost.setChoice}
          />
        </Inline>
      </div>
      {cost.choice === NEW && (
        <>
          <div className="org-edialog__row">
            <Text size="sm">Cost name</Text>
            <TextField
              aria-label="New cost name"
              placeholder={entityName || 'Cost name'}
              value={cost.name}
              onChange={(e) => cost.setName(e.target.value)}
            />
          </div>
          <div className="org-edialog__row">
            <Text size="sm">Date</Text>
            <DatePicker
              ariaLabel="New cost date"
              value={cost.date}
              onChange={(d) => d && cost.setDate(d)}
            />
          </div>
        </>
      )}
      {cost.choice !== NONE && (
        <div className="org-edialog__row">
          <Text size="sm">Price</Text>
          <TextField
            aria-label="Cost price"
            inputMode="decimal"
            placeholder={chosen ? `${priceOf(chosen)} (unchanged)` : 'Optional'}
            value={cost.price}
            onChange={(e) => cost.setPrice(e.target.value)}
          />
        </div>
      )}
      {cost.invalid && <Text variant="danger">A price is not a number.</Text>}
    </Stack>
  );
}

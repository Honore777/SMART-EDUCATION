'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Package,
  PackagePlus,
  PackageMinus,
  AlertTriangle,
  PackageX,
  History,
  Pencil,
  RotateCcw,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import {
  Button,
  Card,
  CardHeader,
  CardBody,
  Input,
  Select,
  Textarea,
  Modal,
  Alert,
  DataTable,
  Badge,
  StatCard,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { Paginated } from '@/lib/types';

interface StockItem {
  id: number;
  name: string;
  unit: string;
  current_quantity: string;
  reorder_level: string;
  ideal_level: string;
  status: 'in_stock' | 'low' | 'out';
}

interface StockMovement {
  id: number;
  stock_item_id: number;
  item_name: string;
  unit: string;
  transaction_type: 'in' | 'out';
  quantity: string;
  unit_cost: string;
  date: string;
  note?: string | null;
  recorded_by?: string | null;
}

const num = (v: string | number) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger'> = {
  in_stock: 'success',
  low: 'warning',
  out: 'danger',
};

/**
 * The store desk: what is on the shelf, what came in and went out, and how
 * many days each item will last — all in one place.
 */
export default function StockPage() {
  const t = useTranslations('stock');
  const tc = useTranslations('common');
  const toast = useToast();

  const [items, setItems] = useState<StockItem[]>([]);
  const [forecast, setForecast] = useState<any[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [movesLoading, setMovesLoading] = useState(true);

  const [itemForm, setItemForm] = useState({
    name: '',
    unit: '',
    current_quantity: '',
    reorder_level: '',
    ideal_level: '',
  });
  const [tx, setTx] = useState({
    stock_item_id: '',
    transaction_type: 'in',
    quantity: '',
    unit_cost: '',
    date: '',
    note: '',
  });
  const [editTarget, setEditTarget] = useState<StockItem | null>(null);
  const [editForm, setEditForm] = useState({ name: '', unit: '', reorder_level: '', ideal_level: '' });
  const [filterItem, setFilterItem] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [saving, setSaving] = useState(false);

  const loadItems = useCallback(() => {
    setItemsLoading(true);
    Promise.all([api<StockItem[]>('/stock/items'), api<any[]>('/stock/forecast')])
      .then(([it, fc]) => {
        setItems(it || []);
        setForecast(fc || []);
      })
      .catch((err: Error) => toast.error('Could not load stock', err.message))
      .finally(() => setItemsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMovements = useCallback(() => {
    setMovesLoading(true);
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (filterItem) params.set('stock_item_id', filterItem);
    if (filterType) params.set('transaction_type', filterType);
    if (filterFrom) params.set('start_date', filterFrom);
    if (filterTo) params.set('end_date', filterTo);
    api<Paginated<StockMovement>>(`/stock/transactions?${params}`)
      .then((d) => {
        setMovements(d.items);
        setMeta({
          page: d.page, page_size: d.page_size, total: d.total,
          total_pages: d.total_pages, has_next: d.has_next, has_prev: d.has_prev,
        });
      })
      .catch((err: Error) => toast.error('Could not load movements', err.message))
      .finally(() => setMovesLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, filterItem, filterType, filterFrom, filterTo]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);
  useEffect(() => {
    loadMovements();
  }, [loadMovements]);
  useEffect(() => {
    setPage(1);
  }, [filterItem, filterType, filterFrom, filterTo, pageSize]);

  const lowCount = items.filter((i) => i.status === 'low').length;
  const outCount = items.filter((i) => i.status === 'out').length;
  const forecastByItem = useMemo(
    () => new Map(forecast.map((f) => [f.stock_item_id, f])),
    [forecast]
  );

  const createItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/stock/items', {
        method: 'POST',
        body: JSON.stringify({
          name: itemForm.name.trim(),
          unit: itemForm.unit.trim(),
          current_quantity: parseFloat(itemForm.current_quantity) || 0,
          reorder_level: parseFloat(itemForm.reorder_level) || 0,
          ideal_level: parseFloat(itemForm.ideal_level) || 0,
        }),
      });
      toast.success('Stock item added');
      setItemForm({ name: '', unit: '', current_quantity: '', reorder_level: '', ideal_level: '' });
      loadItems();
    } catch (err) {
      toast.error('Could not add item', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const createTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/stock/transactions', {
        method: 'POST',
        body: JSON.stringify({
          stock_item_id: parseInt(tx.stock_item_id, 10),
          transaction_type: tx.transaction_type,
          quantity: parseFloat(tx.quantity),
          unit_cost: tx.unit_cost ? parseFloat(tx.unit_cost) : 0,
          date: tx.date || undefined,
          note: tx.note.trim() || undefined,
        }),
      });
      toast.success('Movement recorded');
      setTx({ stock_item_id: '', transaction_type: 'in', quantity: '', unit_cost: '', date: '', note: '' });
      loadItems();
      loadMovements();
    } catch (err) {
      toast.error('Could not record movement', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (row: StockItem) => {
    setEditTarget(row);
    setEditForm({
      name: row.name,
      unit: row.unit,
      reorder_level: String(row.reorder_level),
      ideal_level: String(row.ideal_level),
    });
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    try {
      await api(`/stock/items/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          unit: editForm.unit.trim(),
          reorder_level: parseFloat(editForm.reorder_level) || 0,
          ideal_level: parseFloat(editForm.ideal_level) || 0,
        }),
      });
      toast.success('Item updated');
      setEditTarget(null);
      loadItems();
    } catch (err) {
      toast.error('Could not update item', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const itemColumns: Column<StockItem>[] = [
    {
      key: 'name',
      header: t('item'),
      render: (row) => (
        <span>
          <span className="block font-medium text-ink-900">{row.name}</span>
          <span className="text-2xs text-ink-500">per {row.unit}</span>
        </span>
      ),
    },
    {
      key: 'qty',
      header: t('on_hand'),
      align: 'right',
      render: (row) => (
        <span className="font-semibold text-ink-900">
          {num(row.current_quantity)} {row.unit}
        </span>
      ),
    },
    {
      key: 'reorder',
      header: t('reorder_at'),
      align: 'right',
      hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-ink-600">
          {num(row.reorder_level)} {row.unit}
        </span>
      ),
    },
    {
      key: 'days',
      header: t('lasts'),
      align: 'right',
      hideOnMobile: true,
      render: (row) => {
        const f = forecastByItem.get(row.id);
        if (!f || f.days_remaining === null || f.days_remaining === undefined) {
          return <span className="text-sm text-ink-400">—</span>;
        }
        return (
          <span
            className={
              f.days_remaining < 7 ? 'font-medium text-warning-600' : 'text-sm text-ink-600'
            }
          >
            ~{Math.round(f.days_remaining)} {t('days')}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: tc('status'),
      render: (row) => <Badge tone={STATUS_TONE[row.status]}>{t(row.status)}</Badge>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => openEdit(row)}>
          {tc('edit')}
        </Button>
      ),
    },
  ];

  const moveColumns: Column<StockMovement>[] = [
    {
      key: 'date',
      header: tc('date'),
      className: 'whitespace-nowrap',
      render: (row) => <span className="text-sm text-ink-600">{formatDate(row.date)}</span>,
    },
    {
      key: 'item',
      header: t('item'),
      render: (row) => <span className="font-medium text-ink-900">{row.item_name}</span>,
    },
    {
      key: 'type',
      header: t('movement_history'),
      render: (row) =>
        row.transaction_type === 'in' ? (
          <Badge tone="success" icon={<PackagePlus size={12} />}>Stock in</Badge>
        ) : (
          <Badge tone="neutral" icon={<PackageMinus size={12} />}>Stock out</Badge>
        ),
    },
    {
      key: 'qty',
      header: t('quantity'),
      align: 'right',
      render: (row) => (
        <span className="font-semibold text-ink-900">
          {row.transaction_type === 'in' ? '+' : '−'}
          {num(row.quantity)} {row.unit}
        </span>
      ),
    },
    {
      key: 'cost',
      header: t('unit_cost'),
      align: 'right',
      hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-ink-600">
          {Number(row.unit_cost) > 0 ? num(row.unit_cost) : '—'}
        </span>
      ),
    },
    {
      key: 'note',
      header: t('note'),
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-ink-600">{row.note || '—'}</span>,
    },
    {
      key: 'by',
      header: tc('recorded_by'),
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-ink-600">{row.recorded_by ?? '—'}</span>,
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">
            {t('subtitle')}
          </p>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('items_tracked')} value={items.length} icon={<Package size={20} />} tone="brand" />
        <StatCard label={t('running_low')} value={lowCount} icon={<AlertTriangle size={20} />} tone="warning" />
        <StatCard label={t('out_of_stock')} value={outCount} icon={<PackageX size={20} />} tone="danger" />
        <StatCard label={t('movements_recorded')} value={meta?.total ?? 0} icon={<History size={20} />} tone="neutral" />
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card flush>
          <CardHeader
            title={t('new_item')}
            description={t('new_item_hint')}
          />
          <CardBody>
          <form onSubmit={createItem} className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('item_name')}
              value={itemForm.name}
              onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
              placeholder="e.g. Rice"
              required
            />
            <Input
              label={t('unit')}
              value={itemForm.unit}
              onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
              placeholder="kg, bags, litres"
              required
            />
            <Input
              label={t('opening_quantity')}
              type="number"
              step="0.01"
              min={0}
              value={itemForm.current_quantity}
              onChange={(e) => setItemForm({ ...itemForm, current_quantity: e.target.value })}
              hint={t('opening_quantity_hint')}
              required
            />
            <Input
              label={t('reorder')}
              type="number"
              step="0.01"
              min={0}
              value={itemForm.reorder_level}
              onChange={(e) => setItemForm({ ...itemForm, reorder_level: e.target.value })}
              hint={t('reorder_hint')}
              required
            />
            <Input
              label={t('ideal_level')}
              type="number"
              step="0.01"
              min={0}
              value={itemForm.ideal_level}
              onChange={(e) => setItemForm({ ...itemForm, ideal_level: e.target.value })}
            />
            <div className="flex items-end">
              <Button type="submit" loading={saving} className="w-full">
                {t('add_item')}
              </Button>
            </div>
          </form>
          </CardBody>
        </Card>

        <Card flush>
          <CardHeader
            title={t('record_movement')}
            description={t('record_movement_hint')}
          />
          <CardBody>
          <form onSubmit={createTx} className="grid gap-4 sm:grid-cols-2">
            <Select
              label={t('item')}
              value={tx.stock_item_id}
              onChange={(e) => setTx({ ...tx, stock_item_id: e.target.value })}
              required
            >
              <option value="">{tc('search')}…</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} — {num(i.current_quantity)} {i.unit} on hand
                </option>
              ))}
            </Select>
            <Select
              label={t('direction')}
              value={tx.transaction_type}
              onChange={(e) => setTx({ ...tx, transaction_type: e.target.value })}
            >
              <option value="in">{t('stock_in_purchase')}</option>
              <option value="out">{t('stock_out_usage')}</option>
            </Select>
            <Input
              label={t('quantity')}
              type="number"
              step="0.01"
              min={0}
              value={tx.quantity}
              onChange={(e) => setTx({ ...tx, quantity: e.target.value })}
              required
            />
            <Input
              label={t('unit_cost')}
              type="number"
              step="0.01"
              min={0}
              value={tx.unit_cost}
              onChange={(e) => setTx({ ...tx, unit_cost: e.target.value })}
              disabled={tx.transaction_type === 'out'}
            />
            <Input
              label="Date"
              type="date"
              value={tx.date}
              onChange={(e) => setTx({ ...tx, date: e.target.value })}
              hint={tc('date')}
            />
            <Input
              label={t('note')}
              value={tx.note}
              onChange={(e) => setTx({ ...tx, note: e.target.value })}
              placeholder="e.g. Term 1 lunch stock"
            />
            <div className="flex items-end sm:col-span-2">
              <Button type="submit" loading={saving} className="w-full">
                {t('record_movement')}
              </Button>
            </div>
          </form>
          </CardBody>
        </Card>
      </div>

      <h2 className="mb-3 font-semibold text-ink-900">{t('on_the_shelf')}</h2>
      <div className="mb-8">
        <DataTable
          columns={itemColumns}
          rows={items}
          rowKey={(row) => row.id}
          loading={itemsLoading}
          emptyIcon={<Package size={26} />}
          emptyTitle={t('no_items')}
          emptyDescription={t('no_items_hint')}
        />
      </div>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-semibold text-ink-900">{t('movement_history')}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label={t('item')}
            value={filterItem}
            onChange={(e) => setFilterItem(e.target.value)}
            className="!w-auto"
          >
            <option value="">{t('all_items')}</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </Select>
          <Select
            label={t('direction')}
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="!w-auto"
          >
            <option value="">{t('in_and_out')}</option>
            <option value="in">{t('stock_in')}</option>
            <option value="out">{t('stock_out')}</option>
          </Select>
          <Input
            label={tc('from')}
            type="date"
            value={filterFrom}
            onChange={(e) => setFilterFrom(e.target.value)}
            className="!w-auto"
          />
          <Input
            label={tc('to')}
            type="date"
            value={filterTo}
            onChange={(e) => setFilterTo(e.target.value)}
            className="!w-auto"
          />
          {(filterItem || filterType || filterFrom || filterTo) && (
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcw size={14} />}
              onClick={() => {
                setFilterItem('');
                setFilterType('');
                setFilterFrom('');
                setFilterTo('');
              }}
            >
              {tc('reset')}
            </Button>
          )}
        </div>
      </div>
      <DataTable
        columns={moveColumns}
        rows={movements}
        rowKey={(row) => row.id}
        loading={movesLoading}
        meta={meta}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyIcon={<History size={26} />}
        emptyTitle={t('no_movements')}
        emptyDescription={t('no_movements_hint')}
      />

      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit ${editTarget.name}` : 'Edit item'}
        description={t('edit_hint')}
      >
        <form onSubmit={saveEdit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('item_name')}
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
            <Input
              label={t('unit')}
              value={editForm.unit}
              onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
              required
            />
            <Input
              label={t('reorder')}
              type="number"
              step="0.01"
              min={0}
              value={editForm.reorder_level}
              onChange={(e) => setEditForm({ ...editForm, reorder_level: e.target.value })}
              required
            />
            <Input
              label={t('ideal_level')}
              type="number"
              step="0.01"
              min={0}
              value={editForm.ideal_level}
              onChange={(e) => setEditForm({ ...editForm, ideal_level: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" loading={saving}>
              {tc('save')}
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}

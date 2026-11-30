"use client";

import { type FC } from "react";
import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { flexRender, useTable } from "@tanstack/react-table";
import {
  tableFeatures,
  type TableColumnDef,
  type TableRowModel,
} from "@/components/table-features";
import { formatSatori } from "@/lib/format";
import type { LivePool } from "@/lib/satorinet/api";

interface Pool {
  pool_address: string;
  pool_name: string;
  total_staking_power: number;
  contributor_count: number;
  /** Registry entry joined to this ranked pool; absent when it is not listed (or ambiguous). */
  live?: LivePool;
}

interface TopPoolsProps {
  pools: Pool[];
  date: Date;
  showLiveMetrics: boolean;
}

/** Registry values are real zeros; a missing registry entry is "n/a", never 0. */
function Na({ reason }: { reason: string }) {
  return (
    <span className="text-muted-foreground" title={reason}>
      n/a
    </span>
  );
}

const NOT_LISTED = "Not listed in the live satorinet.io pool registry";

function liveCell(pool: Pool, render: (live: LivePool) => string | number | null) {
  const value = pool.live ? render(pool.live) : null;
  return (
    <div className="text-right tabular-nums">
      {value ?? <Na reason={pool.live ? "Not reported by the registry" : NOT_LISTED} />}
    </div>
  );
}

const getColumns = (isLive: boolean): TableColumnDef<Pool>[] => {
  const cols: TableColumnDef<Pool>[] = [
    {
      accessorKey: "pool",
      header: "Pool",
      cell: ({ row }) => {
        return (
          <Link
            href={`/address/${row.original.pool_address}`}
            className="block min-w-0"
          >
            <div className="min-w-0 text-sm font-bold text-primary truncate">
              {row.original.pool_name}
            </div>
            <div className="min-w-0 text-xs text-muted-foreground truncate">
              {row.original.pool_address}
            </div>
          </Link>
        );
      },
    },
    {
      accessorKey: "balance",
      header: () => <div className="text-right">Total Staking Power</div>,
      cell: ({ row }) => (
        <div className="text-right tabular-nums">
          {formatSatori(row.original.total_staking_power)}
        </div>
      ),
    },
    {
      accessorKey: "contributor_count",
      header: () => <div className="text-right">Contributor Count</div>,
      cell: ({ row }) => (
        <div className="text-right tabular-nums">{row.original.contributor_count}</div>
      ),
    },
  ];

  if (isLive) {
    cols.push(
      {
        accessorKey: "workers",
        header: () => <div className="text-right">Workers (Live)</div>,
        cell: ({ row }) =>
          liveCell(row.original, (live) => `${live.active_workers} / ${live.worker_count}`),
      },
      {
        accessorKey: "lender_count",
        header: () => <div className="text-right">Lenders (Live)</div>,
        cell: ({ row }) => liveCell(row.original, (live) => live.lender_count),
      },
      {
        accessorKey: "total_lent",
        header: () => <div className="text-right">Total Lent (Live)</div>,
        cell: ({ row }) => liveCell(row.original, (live) => formatSatori(live.total_lent)),
      },
      {
        accessorKey: "avg_worker_earnings",
        header: () => <div className="text-right whitespace-nowrap">Avg Earnings (Live)</div>,
        cell: ({ row }) =>
          liveCell(row.original, (live) => `${formatSatori(live.avg_worker_earnings)}/d`),
      },
      {
        accessorKey: "commission",
        header: () => <div className="text-right">Fee (Live)</div>,
        cell: ({ row }) =>
          liveCell(row.original, (live) => `${(live.commission * 100).toFixed(1)}%`),
      },
      {
        accessorKey: "version",
        header: () => <div className="text-right">Version (Live)</div>,
        cell: ({ row }) => liveCell(row.original, (live) => live.version),
      }
    );
  }

  return cols;
};

function MyRow({ row }: { row: TableRowModel<Pool> }) {
  return (
    <TableRow
      data-state={row.getIsSelected() && "selected"}
      className="relative z-0"
    >
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </TableCell>
      ))}
    </TableRow>
  );
}

const TopPools: FC<TopPoolsProps> = ({ pools, showLiveMetrics }) => {
  const columns = getColumns(showLiveMetrics);

  const table = useTable({
    features: tableFeatures,
    data: pools,
    columns,
    getRowId: (row) => row.pool_address,
    // The table has no pager: the default page size of 10 silently hid ranks 11-30.
    initialState: { pagination: { pageIndex: 0, pageSize: Math.max(pools.length, 1) } },
  });

  return (
    <div className="w-full overflow-x-auto">
      <Table>
        <TableHeader className="bg-muted sticky top-0 z-10">
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                return (
                  <TableHead key={header.id} colSpan={header.colSpan}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows?.length ? (
            table
              .getRowModel()
              .rows.map((row) => <MyRow key={row.id} row={row} />)
          ) : (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className="h-24 text-center"
              >
                No results.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
};

export default TopPools;

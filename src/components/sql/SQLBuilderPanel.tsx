import { FormEvent, useMemo, useState } from 'react'
import { Database, Eraser, Sparkles, WandSparkles } from 'lucide-react'
import { WorkspaceDataset } from '../../services/api'

type BuilderTab = 'clean' | 'transform' | 'advanced'
type CleanOperation = 'duplicates' | 'fill_missing' | 'convert_type' | 'remove_invalid' | 'trim_text'
type TransformOperation =
  | 'add_column'
  | 'rename_column'
  | 'modify_type'
  | 'drop_column'
  | 'calculated_column'
  | 'filter_rows'
  | 'sort_rows'
  | 'update_rows'
  | 'delete_rows'
  | 'insert_row'
type AdvancedOperation =
  | 'select'
  | 'create_table'
  | 'drop_table'
  | 'truncate'
  | 'join'
  | 'group_having'
  | 'subquery'
  | 'cte'
  | 'recursive_cte'
  | 'window'
  | 'union'
  | 'intersect'
  | 'except'
  | 'pivot'
  | 'unpivot'
  | 'merge'

interface SQLBuilderPanelProps {
  tables: WorkspaceDataset[]
  selectedTable?: WorkspaceDataset
  onUseSQL: (sql: string) => void
}

const SQL_TYPES = ['INTEGER', 'BIGINT', 'DOUBLE', 'DECIMAL(18, 2)', 'VARCHAR', 'BOOLEAN', 'DATE', 'TIMESTAMP']
const FILTER_OPERATORS = ['=', '<>', '>', '>=', '<', '<=', 'IS NULL', 'IS NOT NULL']
const HAVING_OPERATORS = ['>', '>=', '=', '<=', '<']

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`
}

function sanitizeTableName(name: string): string {
  let cleaned = name
    .replace(/\.(csv|xlsx|xls|json)$/i, '')
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!cleaned) cleaned = 'table_data'
  if (/^\d/.test(cleaned)) cleaned = `t_${cleaned}`
  return cleaned
}

function typeForColumn(table: WorkspaceDataset, column: string): string {
  const declaredType = table.column_types?.[column]
  if (declaredType) return declaredType.toUpperCase()
  const value = table.rows.find(row => row[column] !== null && row[column] !== undefined)?.[column]
  if (typeof value === 'number') return Number.isInteger(value) ? 'BIGINT' : 'DOUBLE'
  if (typeof value === 'boolean') return 'BOOLEAN'
  return 'VARCHAR'
}

function isNumericType(type: string): boolean {
  return /(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|REAL|FLOAT|DOUBLE|DECIMAL|NUMERIC)/i.test(type)
}

function isTextType(type: string): boolean {
  return /(CHAR|VARCHAR|TEXT|STRING)/i.test(type)
}

function sqlLiteral(value: string, type: string): string {
  const trimmed = value.trim()
  if (/^null$/i.test(trimmed)) return 'NULL'
  if (isNumericType(type)) {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      throw new Error(`Enter a valid numeric value for this ${type} column.`)
    }
    return trimmed
  }
  if (/BOOLEAN/i.test(type)) {
    if (!/^(true|false)$/i.test(trimmed)) throw new Error('Enter TRUE, FALSE, or NULL for this BOOLEAN column.')
    return trimmed.toUpperCase()
  }
  return `'${value.replace(/'/g, "''")}'`
}

function getValue(formData: FormData, name: string, label: string): string {
  const value = formData.get(name)
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  return value.trim()
}

function sqlCondition(
  formData: FormData,
  columnName: string,
  operatorName: string,
  valueName: string,
  table: WorkspaceDataset
): string {
  const column = getValue(formData, columnName, 'Condition column')
  const operator = getValue(formData, operatorName, 'Condition')
  if (!FILTER_OPERATORS.includes(operator)) throw new Error('Choose a supported condition.')
  const left = quoteIdentifier(column)
  if (operator === 'IS NULL' || operator === 'IS NOT NULL') return `${left} ${operator}`
  const value = getValue(formData, valueName, 'Condition value')
  return `${left} ${operator} ${sqlLiteral(value, typeForColumn(table, column))}`
}

export function SQLBuilderPanel({ tables, selectedTable, onUseSQL }: SQLBuilderPanelProps) {
  const [activeTab, setActiveTab] = useState<BuilderTab>('clean')
  const [cleanOperation, setCleanOperation] = useState<CleanOperation>('duplicates')
  const [transformOperation, setTransformOperation] = useState<TransformOperation>('add_column')
  const [advancedOperation, setAdvancedOperation] = useState<AdvancedOperation>('select')
  const [fillMethod, setFillMethod] = useState<'value' | 'mean' | 'median' | 'mode'>('mean')
  const [aggregateFunction, setAggregateFunction] = useState<'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX'>('COUNT')
  const [windowFunction, setWindowFunction] = useState<'ROW_NUMBER' | 'RANK' | 'DENSE_RANK' | 'RUNNING_SUM'>('ROW_NUMBER')
  const [otherTableId, setOtherTableId] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  const otherTables = useMemo(
    () => tables.filter(table => table.id !== selectedTable?.id),
    [selectedTable?.id, tables]
  )
  const columns = selectedTable?.columns ?? []
  const selectedOtherTable = otherTables.find(table => table.id === otherTableId) ?? otherTables[0]
  const numericColumns = selectedTable?.columns.filter(column =>
    isNumericType(typeForColumn(selectedTable, column))
  ) ?? []
  const textColumns = selectedTable?.columns.filter(column =>
    isTextType(typeForColumn(selectedTable, column))
  ) ?? []

  const useGeneratedSQL = (sql: string) => {
    setError('')
    setFeedback('SQL is in the editor. Review it, then run it against the Sandbox.')
    onUseSQL(sql)
  }

  const submit = (event: FormEvent<HTMLFormElement>, buildSQL: (data: FormData) => string) => {
    event.preventDefault()
    if (!selectedTable) {
      setError('Select a Sandbox table first.')
      return
    }
    try {
      const sql = buildSQL(new FormData(event.currentTarget))
      useGeneratedSQL(sql)
    } catch (caught) {
      setFeedback('')
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const getOtherTable = (formData: FormData): WorkspaceDataset => {
    const tableId = getValue(formData, 'otherTable', 'Second table')
    const table = otherTables.find(item => item.id === tableId)
    if (!table) throw new Error('Choose a second table from the current workspace layer.')
    return table
  }

  const tableReference = (table: WorkspaceDataset) =>
    table.id === selectedTable?.id ? 'dataset' : quoteIdentifier(sanitizeTableName(table.name))

  const renderColumnSelect = (
    name: string,
    label: string,
    options: string[] = columns,
    required = true
  ) => (
    <label className="grid gap-1 text-xs font-semibold text-muted">
      {label}
      <select name={name} required={required} className="input w-full">
        {options.length ? options.map(column => (
          <option key={column} value={column}>{column}</option>
        )) : <option value="">No compatible columns</option>}
      </select>
    </label>
  )

  const renderTypeSelect = (name = 'targetType', label = 'Target type') => (
    <label className="grid gap-1 text-xs font-semibold text-muted">
      {label}
      <select name={name} className="input w-full" defaultValue="VARCHAR">
        {SQL_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
      </select>
    </label>
  )

  const renderOtherTableSelect = () => (
    <label className="grid gap-1 text-xs font-semibold text-muted">
      Second table
      <select
        name="otherTable"
        required
        className="input w-full"
        disabled={!otherTables.length}
        value={selectedOtherTable?.id ?? ''}
        onChange={event => setOtherTableId(event.target.value)}
      >
        {!selectedOtherTable && <option value="">No second table available</option>}
        {otherTables.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
      </select>
    </label>
  )

  const renderOtherColumnSelect = (name: string, label: string, sharedOnly = false) => {
    const options = selectedOtherTable
      ? sharedOnly
        ? columns.filter(column => selectedOtherTable.columns.includes(column))
        : selectedOtherTable.columns
      : []
    return (
      <label className="grid gap-1 text-xs font-semibold text-muted">
        {label}
        <select name={name} required className="input w-full" disabled={!options.length}>
          {options.length ? options.map(column => (
            <option key={column} value={column}>{column}</option>
          )) : <option value="">No compatible columns</option>}
        </select>
      </label>
    )
  }

  const renderConditionFields = (prefix = '') => (
    <div className="grid gap-3 sm:grid-cols-3">
      {renderColumnSelect(`${prefix}conditionColumn`, 'Condition column')}
      <label className="grid gap-1 text-xs font-semibold text-muted">
        Condition
        <select name={`${prefix}conditionOperator`} className="input w-full" defaultValue="=">
          {FILTER_OPERATORS.map(operator => <option key={operator}>{operator}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs font-semibold text-muted">
        Value (not needed for IS NULL)
        <input name={`${prefix}conditionValue`} className="input w-full" />
      </label>
    </div>
  )

  const handleClean = (event: FormEvent<HTMLFormElement>) => submit(event, data => {
    const operation = getValue(data, 'operation', 'Cleaning operation') as CleanOperation
    if (!selectedTable) throw new Error('Select a Sandbox table first.')
    if (operation === 'duplicates') {
      return 'CREATE OR REPLACE TABLE dataset AS SELECT DISTINCT * FROM dataset'
    }
    if (operation === 'trim_text') {
      if (!textColumns.length) throw new Error('The selected table has no text columns to trim.')
      return `UPDATE dataset SET ${textColumns.map(column => {
        const quoted = quoteIdentifier(column)
        return `${quoted} = TRIM(${quoted})`
      }).join(', ')}`
    }

    const column = getValue(data, 'column', 'Column')
    const quotedColumn = quoteIdentifier(column)
    if (operation === 'fill_missing') {
      let replacement: string
      if (fillMethod === 'value') {
        replacement = sqlLiteral(
          getValue(data, 'fillValue', 'Replacement value'),
          typeForColumn(selectedTable, column)
        )
      } else {
        const aggregations = { mean: 'AVG', median: 'MEDIAN', mode: 'MODE' } as const
        const aggregation = aggregations[fillMethod]
        if ((fillMethod === 'mean' || fillMethod === 'median') && !isNumericType(typeForColumn(selectedTable, column))) {
          throw new Error(`${fillMethod} can only be used with a numeric column.`)
        }
        replacement = `(SELECT ${aggregation}(${quotedColumn}) FROM dataset WHERE ${quotedColumn} IS NOT NULL)`
      }
      const missing = `${quotedColumn} IS NULL OR TRIM(CAST(${quotedColumn} AS VARCHAR)) = ''`
      return `UPDATE dataset SET ${quotedColumn} = ${replacement} WHERE ${missing}`
    }

    const targetType = getValue(data, 'targetType', 'Target type')
    if (!SQL_TYPES.includes(targetType)) throw new Error('Choose a supported SQL type.')
    if (operation === 'convert_type') {
      return `ALTER TABLE dataset ALTER COLUMN ${quotedColumn} SET DATA TYPE ${targetType} USING TRY_CAST(${quotedColumn} AS ${targetType})`
    }
    return `DELETE FROM dataset WHERE ${quotedColumn} IS NOT NULL AND TRY_CAST(${quotedColumn} AS ${targetType}) IS NULL`
  })

  const handleTransform = (event: FormEvent<HTMLFormElement>) => submit(event, data => {
    if (!selectedTable) throw new Error('Select a Sandbox table first.')
    const operation = getValue(data, 'operation', 'Transformation') as TransformOperation
    if (operation === 'add_column') {
      const name = getValue(data, 'newColumn', 'New column name')
      if (columns.some(column => column.toLowerCase() === name.toLowerCase())) {
        throw new Error('That column already exists.')
      }
      const type = getValue(data, 'targetType', 'Target type')
      if (!SQL_TYPES.includes(type)) throw new Error('Choose a supported SQL type.')
      return `ALTER TABLE dataset ADD COLUMN ${quoteIdentifier(name)} ${type}`
    }
    if (operation === 'rename_column') {
      const oldName = getValue(data, 'sourceColumn', 'Column')
      const newName = getValue(data, 'newColumn', 'New column name')
      if (columns.some(column => column.toLowerCase() === newName.toLowerCase())) {
        throw new Error('That column already exists.')
      }
      return `ALTER TABLE dataset RENAME COLUMN ${quoteIdentifier(oldName)} TO ${quoteIdentifier(newName)}`
    }
    if (operation === 'modify_type') {
      const column = getValue(data, 'sourceColumn', 'Column')
      const type = getValue(data, 'targetType', 'Target type')
      if (!SQL_TYPES.includes(type)) throw new Error('Choose a supported SQL type.')
      const quoted = quoteIdentifier(column)
      return `ALTER TABLE dataset ALTER COLUMN ${quoted} SET DATA TYPE ${type} USING TRY_CAST(${quoted} AS ${type})`
    }
    if (operation === 'drop_column') {
      return `ALTER TABLE dataset DROP COLUMN ${quoteIdentifier(getValue(data, 'sourceColumn', 'Column'))}`
    }
    if (operation === 'calculated_column') {
      const name = getValue(data, 'newColumn', 'Calculated column name')
      if (columns.some(column => column.toLowerCase() === name.toLowerCase())) {
        throw new Error('That column already exists.')
      }
      const source = getValue(data, 'sourceColumn', 'Source column')
      if (!numericColumns.includes(source)) throw new Error('Choose a numeric source column.')
      const operator = getValue(data, 'mathOperator', 'Calculation')
      if (!['+', '-', '*', '/'].includes(operator)) throw new Error('Choose a supported calculation.')
      const constant = getValue(data, 'constant', 'Number')
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(constant)) {
        throw new Error('Enter a valid number for the calculation.')
      }
      const quotedName = quoteIdentifier(name)
      return `ALTER TABLE dataset ADD COLUMN ${quotedName} DOUBLE; UPDATE dataset SET ${quotedName} = ${quoteIdentifier(source)} ${operator} ${constant}`
    }
    if (operation === 'filter_rows') {
      const condition = sqlCondition(data, 'conditionColumn', 'conditionOperator', 'conditionValue', selectedTable)
      return `SELECT * FROM dataset WHERE ${condition} LIMIT 500`
    }
    if (operation === 'sort_rows') {
      const column = getValue(data, 'sortColumn', 'Sort column')
      const direction = getValue(data, 'sortDirection', 'Sort direction')
      if (!['ASC', 'DESC'].includes(direction)) throw new Error('Choose ASC or DESC.')
      return `SELECT * FROM dataset ORDER BY ${quoteIdentifier(column)} ${direction} LIMIT 500`
    }
    if (operation === 'update_rows') {
      const target = getValue(data, 'targetColumn', 'Column to update')
      const value = sqlLiteral(getValue(data, 'newValue', 'New value'), typeForColumn(selectedTable, target))
      const condition = sqlCondition(data, 'conditionColumn', 'conditionOperator', 'conditionValue', selectedTable)
      return `UPDATE dataset SET ${quoteIdentifier(target)} = ${value} WHERE ${condition}`
    }
    if (operation === 'delete_rows') {
      const condition = sqlCondition(data, 'conditionColumn', 'conditionOperator', 'conditionValue', selectedTable)
      return `DELETE FROM dataset WHERE ${condition}`
    }

    const values = columns.map(column => {
      const value = getValue(data, `row:${column}`, `Value for ${column}`)
      return sqlLiteral(value, typeForColumn(selectedTable, column))
    })
    return `INSERT INTO dataset (${columns.map(quoteIdentifier).join(', ')}) VALUES (${values.join(', ')})`
  })

  const handleAdvanced = (event: FormEvent<HTMLFormElement>) => submit(event, data => {
    if (!selectedTable) throw new Error('Select a Sandbox table first.')
    const operation = getValue(data, 'operation', 'SQL operation') as AdvancedOperation
    const active = tableReference(selectedTable)
    if (operation === 'select') return `SELECT * FROM ${active} LIMIT 100`
    if (operation === 'create_table') {
      const name = getValue(data, 'tableName', 'New table name')
      const normalized = sanitizeTableName(name).toLowerCase()
      if (tables.some(table => sanitizeTableName(table.name).toLowerCase() === normalized)) {
        throw new Error('A table with that name already exists in this workspace layer.')
      }
      return `CREATE TABLE ${quoteIdentifier(sanitizeTableName(name))} AS SELECT * FROM ${active}`
    }
    if (operation === 'drop_table') {
      const tableId = getValue(data, 'dropTable', 'Table to drop')
      const table = tables.find(item => item.id === tableId)
      if (!table) throw new Error('Choose a table to drop.')
      return `DROP TABLE ${tableReference(table)}`
    }
    if (operation === 'truncate') return `TRUNCATE TABLE ${active}`
    if (operation === 'recursive_cte') {
      const limit = Number(getValue(data, 'recursiveLimit', 'Sequence end'))
      if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
        throw new Error('Sequence end must be an integer from 1 to 10000.')
      }
      return `WITH RECURSIVE sequence(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM sequence WHERE n < ${limit}) SELECT n FROM sequence`
    }
    if (operation === 'cte') {
      return `WITH source_rows AS (SELECT * FROM ${active}) SELECT * FROM source_rows LIMIT 100`
    }

    const other = getOtherTable(data)
    const otherRef = tableReference(other)
    const commonColumns = columns.filter(column => other.columns.includes(column))
    if (operation === 'join') {
      const left = getValue(data, 'leftJoinColumn', 'Left join column')
      const right = getValue(data, 'rightJoinColumn', 'Right join column')
      const joinType = getValue(data, 'joinType', 'Join type')
      if (!['INNER', 'LEFT', 'RIGHT', 'FULL OUTER'].includes(joinType)) throw new Error('Choose a supported join type.')
      return `SELECT a.*, b.* FROM ${active} AS a ${joinType} JOIN ${otherRef} AS b ON a.${quoteIdentifier(left)} = b.${quoteIdentifier(right)} LIMIT 500`
    }
    if (operation === 'group_having') {
      const groupColumn = getValue(data, 'groupColumn', 'Group column')
      const aggregate = getValue(data, 'aggregateFunction', 'Aggregate')
      const metric = aggregate === 'COUNT' ? '*' : quoteIdentifier(getValue(data, 'metricColumn', 'Metric column'))
      const threshold = getValue(data, 'havingValue', 'HAVING threshold')
      if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(aggregate)) throw new Error('Choose a supported aggregate.')
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(threshold)) {
        throw new Error('Enter a numeric HAVING threshold.')
      }
      const comparison = getValue(data, 'havingOperator', 'HAVING condition')
      if (!HAVING_OPERATORS.includes(comparison)) throw new Error('Choose a supported HAVING condition.')
      const expr = `${aggregate}(${metric})`
      return `SELECT ${quoteIdentifier(groupColumn)}, ${expr} AS aggregate_value FROM ${active} GROUP BY ${quoteIdentifier(groupColumn)} HAVING ${expr} ${comparison} ${threshold} ORDER BY aggregate_value DESC`
    }
    if (operation === 'subquery' || operation === 'union' || operation === 'intersect' || operation === 'except') {
      if (!commonColumns.length) throw new Error('The selected tables have no identically named columns for this operation.')
      const column = getValue(data, 'commonColumn', 'Shared column')
      const quoted = quoteIdentifier(column)
      if (operation === 'subquery') {
        return `SELECT * FROM ${active} WHERE ${quoted} IN (SELECT ${quoted} FROM ${otherRef})`
      }
      const setOperation = operation.toUpperCase()
      return `SELECT ${quoted} FROM ${active} ${setOperation} SELECT ${quoted} FROM ${otherRef}`
    }
    if (operation === 'window') {
      const orderColumn = getValue(data, 'orderColumn', 'Window ordering column')
      if (windowFunction === 'RUNNING_SUM') {
        const metric = getValue(data, 'metricColumn', 'Numeric metric')
        if (!numericColumns.includes(metric)) throw new Error('Choose a numeric metric.')
        return `SELECT *, SUM(${quoteIdentifier(metric)}) OVER (ORDER BY ${quoteIdentifier(orderColumn)} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_sum FROM ${active}`
      }
      return `SELECT *, ${windowFunction}() OVER (ORDER BY ${quoteIdentifier(orderColumn)}) AS window_value FROM ${active}`
    }
    if (operation === 'pivot') {
      const pivotColumn = getValue(data, 'pivotColumn', 'Pivot column')
      const metric = getValue(data, 'metricColumn', 'Numeric metric')
      if (!numericColumns.includes(metric)) throw new Error('Choose a numeric metric.')
      return `PIVOT ${active} ON ${quoteIdentifier(pivotColumn)} USING SUM(${quoteIdentifier(metric)})`
    }
    if (operation === 'unpivot') {
      const selectedColumns = data.getAll('unpivotColumn').filter((value): value is string => typeof value === 'string')
      if (selectedColumns.length < 2) throw new Error('Select at least two columns to unpivot.')
      if (selectedColumns.some(column => !numericColumns.includes(column))) {
        throw new Error('Choose only numeric columns to unpivot.')
      }
      return `UNPIVOT ${active} ON ${selectedColumns.map(quoteIdentifier).join(', ')} INTO NAME metric VALUE amount`
    }
    if (operation === 'merge') {
      if (!commonColumns.length) throw new Error('The selected tables have no identically named columns for MERGE.')
      const key = getValue(data, 'mergeKey', 'Match key')
      const updateColumns = commonColumns.filter(column => column !== key)
      if (!updateColumns.length) throw new Error('MERGE needs a shared non-key column to update.')
      const updateSQL = updateColumns.map(column =>
        `${quoteIdentifier(column)} = source.${quoteIdentifier(column)}`
      ).join(', ')
      const insertColumns = commonColumns.map(quoteIdentifier).join(', ')
      const insertValues = commonColumns.map(column => `source.${quoteIdentifier(column)}`).join(', ')
      return `MERGE INTO ${active} AS target USING ${otherRef} AS source ON target.${quoteIdentifier(key)} = source.${quoteIdentifier(key)} WHEN MATCHED THEN UPDATE SET ${updateSQL} WHEN NOT MATCHED THEN INSERT (${insertColumns}) VALUES (${insertValues})`
    }
    throw new Error('Choose a supported SQL operation.')
  })

  const activeColumnSelect = (name: string, label: string, values = columns) =>
    renderColumnSelect(name, label, values, true)
  const activeTextColumnSelect = (name: string, label: string) =>
    activeColumnSelect(name, label, textColumns.length ? textColumns : columns)
  const activeNumericColumnSelect = (name: string, label: string) =>
    activeColumnSelect(name, label, numericColumns)

  const tabConfig: { id: BuilderTab; label: string }[] = [
    { id: 'clean', label: 'Clean Data' },
    { id: 'transform', label: 'Transform Data' },
    { id: 'advanced', label: 'Advanced SQL' },
  ]

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line px-4 pt-4">
        <div className="flex items-center gap-2 text-sm font-bold">
          <WandSparkles size={16} className="text-brand" /> SQL Operation Builder
        </div>
        <p className="mt-1 text-xs text-muted">
          Build real SQL for the selected table. Generated statements go to the editor for review; changes execute only in Sandbox.
        </p>
        <div role="tablist" aria-label="SQL operation sections" className="mt-3 flex flex-wrap gap-1">
          {tabConfig.map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => {
                setActiveTab(tab.id)
                setError('')
                setFeedback('')
              }}
              className={`rounded-t-lg border border-b-0 px-3 py-2 text-xs font-bold ${
                activeTab === tab.id ? 'border-line bg-bg text-brand' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" className="bg-bg p-4">
        {!selectedTable ? (
          <p className="text-sm text-muted">Select a table in Database Explorer to build SQL.</p>
        ) : (
          <>
            <div className="mb-3 flex items-center gap-2 text-xs text-muted">
              <Database size={14} /> Target: <span className="font-semibold text-ink">{selectedTable.name}</span>
            </div>

            {activeTab === 'clean' && (
              <form onSubmit={handleClean} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-semibold text-muted">
                    Cleaning operation
                    <select
                      name="operation"
                      className="input w-full"
                      value={cleanOperation}
                      onChange={event => setCleanOperation(event.target.value as CleanOperation)}
                    >
                      <option value="duplicates">Remove duplicate rows</option>
                      <option value="fill_missing">Fill missing / NULL values</option>
                      <option value="convert_type">Convert a column's data type</option>
                      <option value="remove_invalid">Remove invalid records for a type</option>
                      <option value="trim_text">Trim whitespace in text columns</option>
                    </select>
                  </label>
                  {['fill_missing', 'convert_type', 'remove_invalid'].includes(cleanOperation) &&
                    activeColumnSelect('column', 'Column')}
                </div>

                {cleanOperation === 'fill_missing' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Fill method
                      <select
                        className="input w-full"
                        value={fillMethod}
                        onChange={event => setFillMethod(event.target.value as typeof fillMethod)}
                      >
                        <option value="mean">Mean (numeric)</option>
                        <option value="median">Median (numeric)</option>
                        <option value="mode">Most frequent value</option>
                        <option value="value">Specific value</option>
                      </select>
                    </label>
                    {fillMethod === 'value' && (
                      <label className="grid gap-1 text-xs font-semibold text-muted">
                        Replacement value
                        <input name="fillValue" required className="input w-full" placeholder="Value or NULL" />
                      </label>
                    )}
                  </div>
                )}

                {['convert_type', 'remove_invalid'].includes(cleanOperation) && renderTypeSelect()}

                <button type="submit" className="btn-primary py-2 text-xs">
                  <Eraser size={14} /> Generate cleaning SQL
                </button>
              </form>
            )}

            {activeTab === 'transform' && (
              <form onSubmit={handleTransform} className="space-y-3">
                <label className="grid max-w-md gap-1 text-xs font-semibold text-muted">
                  Transformation
                  <select
                    name="operation"
                    className="input w-full"
                    value={transformOperation}
                    onChange={event => setTransformOperation(event.target.value as TransformOperation)}
                  >
                    <option value="add_column">Create column</option>
                    <option value="rename_column">Rename column</option>
                    <option value="modify_type">Modify column type</option>
                    <option value="drop_column">Delete column</option>
                    <option value="calculated_column">Add calculated column</option>
                    <option value="filter_rows">Filter rows</option>
                    <option value="sort_rows">Sort rows</option>
                    <option value="update_rows">Update rows</option>
                    <option value="delete_rows">Delete matching rows</option>
                    <option value="insert_row">Insert row</option>
                  </select>
                </label>

                {transformOperation === 'add_column' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-semibold text-muted">New column name<input name="newColumn" required className="input w-full" /></label>
                    {renderTypeSelect()}
                  </div>
                )}
                {transformOperation === 'rename_column' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeColumnSelect('sourceColumn', 'Column to rename')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">New name<input name="newColumn" required className="input w-full" /></label>
                  </div>
                )}
                {transformOperation === 'modify_type' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeColumnSelect('sourceColumn', 'Column')}
                    {renderTypeSelect()}
                  </div>
                )}
                {transformOperation === 'drop_column' && activeColumnSelect('sourceColumn', 'Column to delete')}
                {transformOperation === 'calculated_column' && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="grid gap-1 text-xs font-semibold text-muted">New column name<input name="newColumn" required className="input w-full" /></label>
                    {activeNumericColumnSelect('sourceColumn', 'Numeric source')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Calculation
                      <select name="mathOperator" className="input w-full">
                        {['+', '-', '*', '/'].map(operator => <option key={operator}>{operator}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs font-semibold text-muted">Number<input name="constant" type="number" step="any" required className="input w-full" /></label>
                  </div>
                )}
                {transformOperation === 'filter_rows' && renderConditionFields()}
                {transformOperation === 'sort_rows' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeColumnSelect('sortColumn', 'Sort by')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Direction
                      <select name="sortDirection" className="input w-full"><option>ASC</option><option>DESC</option></select>
                    </label>
                  </div>
                )}
                {transformOperation === 'update_rows' && (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {activeColumnSelect('targetColumn', 'Column to update')}
                      <label className="grid gap-1 text-xs font-semibold text-muted">New value<input name="newValue" required className="input w-full" /></label>
                    </div>
                    {renderConditionFields()}
                  </div>
                )}
                {transformOperation === 'delete_rows' && renderConditionFields()}
                {transformOperation === 'insert_row' && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {columns.map(column => (
                      <label key={column} className="grid gap-1 text-xs font-semibold text-muted">
                        {column} <span className="font-normal">({typeForColumn(selectedTable, column)})</span>
                        <input name={`row:${column}`} required className="input w-full" placeholder="Value or NULL" />
                      </label>
                    ))}
                  </div>
                )}

                <button type="submit" className="btn-primary py-2 text-xs">
                  <Sparkles size={14} /> Generate transformation SQL
                </button>
              </form>
            )}

            {activeTab === 'advanced' && (
              <form onSubmit={handleAdvanced} className="space-y-3">
                <label className="grid max-w-md gap-1 text-xs font-semibold text-muted">
                  SQL operation
                  <select
                    name="operation"
                    className="input w-full"
                    value={advancedOperation}
                    onChange={event => setAdvancedOperation(event.target.value as AdvancedOperation)}
                  >
                    <option value="select">SELECT</option>
                    <option value="create_table">CREATE TABLE AS SELECT</option>
                    <option value="drop_table">DROP TABLE</option>
                    <option value="truncate">TRUNCATE TABLE</option>
                    <option value="join">JOIN</option>
                    <option value="group_having">GROUP BY / HAVING</option>
                    <option value="subquery">Subquery</option>
                    <option value="cte">CTE</option>
                    <option value="recursive_cte">Recursive CTE</option>
                    <option value="window">Window function</option>
                    <option value="union">UNION</option>
                    <option value="intersect">INTERSECT</option>
                    <option value="except">EXCEPT</option>
                    <option value="pivot">PIVOT</option>
                    <option value="unpivot">UNPIVOT</option>
                    <option value="merge">MERGE</option>
                  </select>
                </label>

                {advancedOperation === 'create_table' && (
                  <label className="grid max-w-md gap-1 text-xs font-semibold text-muted">New table name<input name="tableName" required className="input w-full" placeholder="sales_copy" /></label>
                )}
                {advancedOperation === 'drop_table' && (
                  <label className="grid max-w-md gap-1 text-xs font-semibold text-muted">
                    Table to drop
                    <select name="dropTable" className="input w-full">
                      {tables.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
                    </select>
                  </label>
                )}
                {advancedOperation === 'recursive_cte' && (
                  <label className="grid max-w-xs gap-1 text-xs font-semibold text-muted">Generate sequence through<input name="recursiveLimit" type="number" min="1" max="10000" defaultValue="10" required className="input w-full" /></label>
                )}
                {advancedOperation === 'join' && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {renderOtherTableSelect()}
                    {activeColumnSelect('leftJoinColumn', 'Selected table column')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Join type
                      <select name="joinType" className="input w-full"><option>INNER</option><option>LEFT</option><option>RIGHT</option><option>FULL OUTER</option></select>
                    </label>
                    {renderOtherColumnSelect('rightJoinColumn', 'Other table column')}
                  </div>
                )}
                {advancedOperation === 'group_having' && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {activeTextColumnSelect('groupColumn', 'Group by')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Aggregate
                      <select
                        name="aggregateFunction"
                        value={aggregateFunction}
                        onChange={event => setAggregateFunction(event.target.value as typeof aggregateFunction)}
                        className="input w-full"
                      >
                        {['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].map(fn => <option key={fn}>{fn}</option>)}
                      </select>
                    </label>
                    {aggregateFunction !== 'COUNT' && activeNumericColumnSelect('metricColumn', 'Metric')}
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      HAVING
                      <div className="flex gap-1">
                        <select name="havingOperator" className="input w-20">
                          {HAVING_OPERATORS.map(operator => <option key={operator}>{operator}</option>)}
                        </select>
                        <input name="havingValue" type="number" step="any" required className="input min-w-0 flex-1" />
                      </div>
                    </label>
                  </div>
                )}
                {['subquery', 'union', 'intersect', 'except'].includes(advancedOperation) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {renderOtherTableSelect()}
                    {renderOtherColumnSelect('commonColumn', 'Shared column', true)}
                  </div>
                )}
                {advancedOperation === 'window' && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="grid gap-1 text-xs font-semibold text-muted">
                      Function
                      <select
                        value={windowFunction}
                        onChange={event => setWindowFunction(event.target.value as typeof windowFunction)}
                        className="input w-full"
                      >
                        <option value="ROW_NUMBER">ROW_NUMBER</option>
                        <option value="RANK">RANK</option>
                        <option value="DENSE_RANK">DENSE_RANK</option>
                        <option value="RUNNING_SUM">Running SUM</option>
                      </select>
                    </label>
                    {activeColumnSelect('orderColumn', 'Order by')}
                    {windowFunction === 'RUNNING_SUM' && activeNumericColumnSelect('metricColumn', 'Numeric metric')}
                  </div>
                )}
                {advancedOperation === 'pivot' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeTextColumnSelect('pivotColumn', 'Pivot on')}
                    {activeNumericColumnSelect('metricColumn', 'Sum this numeric column')}
                  </div>
                )}
                {advancedOperation === 'unpivot' && (
                  <fieldset className="rounded-lg border border-line p-3">
                    <legend className="px-1 text-xs font-semibold text-muted">Numeric columns to unpivot (select at least two)</legend>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {numericColumns.map(column => (
                        <label key={column} className="flex items-center gap-2 text-xs text-ink">
                          <input type="checkbox" name="unpivotColumn" value={column} />
                          {column}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {advancedOperation === 'merge' && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    {renderOtherTableSelect()}
                    {renderOtherColumnSelect('mergeKey', 'Match key', true)}
                    <p className="self-end text-xs text-muted">Updates shared non-key columns and inserts unmatched rows.</p>
                  </div>
                )}

                {['join', 'subquery', 'union', 'intersect', 'except', 'merge'].includes(advancedOperation) && !otherTables.length && (
                  <p className="text-xs text-amber-600">Add a second table to the current workspace layer to use this operation.</p>
                )}
                {advancedOperation === 'unpivot' && numericColumns.length < 2 && (
                  <p className="text-xs text-amber-600">UNPIVOT requires at least two numeric columns in the selected table.</p>
                )}

                <button type="submit" className="btn-primary py-2 text-xs">
                  <Sparkles size={14} /> Generate SQL for Editor
                </button>
              </form>
            )}
          </>
        )}

        {(feedback || error) && (
          <p role={error ? 'alert' : 'status'} className={`mt-3 text-xs ${error ? 'text-rose-600' : 'text-muted'}`}>
            {error || feedback}
          </p>
        )}
      </div>
    </div>
  )
}

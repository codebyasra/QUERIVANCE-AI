declare module 'react-grid-layout' {
  import * as React from 'react'

  export interface Layout {
    i: string
    x: number
    y: number
    w: number
    h: number
    minW?: number
    maxW?: number
    minH?: number
    maxH?: number
    static?: boolean
    isDraggable?: boolean
    isResizable?: boolean
  }

  export type Layouts = Record<string, Layout[]>

  export interface ResponsiveProps {
    className?: string
    style?: React.CSSProperties
    width?: number
    layouts?: Layouts
    breakpoints?: Record<string, number>
    cols?: Record<string, number>
    rowHeight?: number
    margin?: [number, number]
    containerPadding?: [number, number]
    isDraggable?: boolean
    isResizable?: boolean
    draggableHandle?: string
    compactType?: 'vertical' | 'horizontal' | null
    onBreakpointChange?: (newBreakpoint: string, newCols: number) => void
    onLayoutChange?: (currentLayout: Layout[], allLayouts: Layouts) => void
    children?: React.ReactNode
  }

  export const Responsive: React.ComponentType<ResponsiveProps>
  export function WidthProvider<P extends object>(
    ComposedComponent: React.ComponentType<P>
  ): React.ComponentType<Omit<P, 'width'>>
}

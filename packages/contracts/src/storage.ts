export interface Connection {
  readonly dialect: 'postgres' | 'sqlite'
  readonly forUpdate: string
  readonly forShare: string
  readonly skipLocked: string
  afterSeconds(seconds:number): string
  query<T extends object = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{rows:T[];rowCount:number}>
  lock(key: string, namespace: number): Promise<void>
}

export interface Storage extends Connection {
  transaction<T>(run:(tx:Connection)=>Promise<T>):Promise<T>
  close():Promise<void>
}

export interface Peers<Connection> {
  // The process that opened the connection, then its parents. Nobody when it ended, and an error when the system doesn't answer.
  lineOf(connection: Connection): Promise<readonly number[]>;
}

import { OCC_SESSION_ADDRESS_PREFIX } from '../../../../shared/agent-session/identity/occ-session-address-prefix'

/** Format bare ids as session addresses (NULL stays NULL); never strip addresses and risk matching handles or Runs. */
export function occSessionAddressSql(occSessionIdSql: string): string {
  return `('${OCC_SESSION_ADDRESS_PREFIX}' || ${occSessionIdSql})`
}

/** The bare id a session address names, NULL for anything else; comparing ids lets the id index serve. */
export function occSessionIdOfAddressSql(addressSql: string): string {
  return `(CASE WHEN substr(${addressSql}, 1, ${OCC_SESSION_ADDRESS_PREFIX.length}) = '${OCC_SESSION_ADDRESS_PREFIX}'
    THEN substr(${addressSql}, ${OCC_SESSION_ADDRESS_PREFIX.length + 1}) END)`
}

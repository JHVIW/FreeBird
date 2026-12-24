import { identityQuery as controlSql } from "@/db/runtime";
import { AccessDenied, authorize, type Identity } from "@/db/scope";
import { z } from "zod";

export async function administrationsFor(user: Identity) {
  const [account] = await controlSql`select login from users where active and id=${user.userId} and session_version=${user.version}`;
  if (!account) throw new AccessDenied();
  const memberships = await controlSql`
    select c.id, c.code, c.name, c.organization_id, m.can_manage, m.can_book, m.can_close, m.can_export
    from company_members m join companies c on m.company_id=c.id
    where m.user_id=${user.userId} and c.active order by c.name, c.id`;
  const groups = await controlSql`
    select o.id, o.name, g.can_manage, g.can_pair from organization_members g
    join organizations o on g.organization_id=o.id where g.user_id=${user.userId} order by o.name`;
  return { login: String(account.login), memberships, groups };
}

export async function authorizePair(user: Identity, first: number, second: number) {
  if (first === second) throw new AccessDenied();
  for (const companyId of [first, second])
    await authorize({ ...user, companyId, permission: "book", origin: "web" });
  const [group] = await controlSql`
    select g.organization_id from organization_members g
    join companies a on a.organization_id=g.organization_id and a.id=${first}
    join companies b on b.organization_id=g.organization_id and b.id=${second}
    where g.user_id=${user.userId} and g.can_pair`;
  if (!group) throw new AccessDenied();
}

// Deelnemers op een historische peildatum, alleen voor een expliciete groepslezer.
export async function membershipsAt(user: Identity, organizationId: number, on: string) {
  z.iso.date().parse(on);
  const { groups } = await administrationsFor(user);
  if (!groups.some(g => g.id === organizationId)) throw new AccessDenied();
  return controlSql`select c.code, u.tax, u.code as unit_code, m.valid_from, m.valid_until
    from fiscal_unit_members m join companies c on c.id=m.company_id
    join fiscal_units u on u.id=m.unit_id
    join organization_members g on g.organization_id=m.organization_id
    where g.user_id=${user.userId} and m.organization_id=${organizationId}
      and m.valid_from <= ${on} and (m.valid_until is null or m.valid_until > ${on})
    order by u.tax, u.code, c.code`;
}

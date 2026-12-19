select id, name, email from users where id = $1;

update users set name = :name, email = :email, updated_at = now() where id = $1 and tenant = ?;

delete from sessions
where expires_at < now()
returning id, user_id;

select a.id, b.name
from a inner join b on b.a_id = a.id
left outer join c on c.id = b.c_id
where a.kind in ('x', 'y') and b.total between 1 and 100
union all
select id, label from legacy
order by id desc
limit 10 offset 5;

insert into metrics (day, value) values ('2026-01-01', 1.5), ('2026-01-02', 2.25);

select case when score > 90 then 'high' when score > 50 then 'mid' else 'low' end as bucket, count(*)
from results group by 1 having count(*) > 2;

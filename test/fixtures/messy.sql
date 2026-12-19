-- report: revenue per active user
select u.id,u.name,sum(o.total) as revenue,count(*) filter (where o.total>0) as paid_orders
from users u left join orders o on o.user_id=u.id
where u.active=true and u.created_at >= now() - interval '30 days'
group by u.id,u.name having sum(o.total) > 100
order by revenue desc limit 25;

/* multi-line
   block comment */
insert into events (kind,payload,amount,note)
values ('purchase','{"sku": "a-1"}',12.50,'it''s a "quoted" -- thing'),
       ('refund',$${"why": "broken; select * from nope"}$$,3,?);

with recent as (
  select * from events where created_at > now() - interval '1 day'
), totals as (
  select kind, count(*) as n from recent group by kind
)
select kind, n from totals order by n desc;

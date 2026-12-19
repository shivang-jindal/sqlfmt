select 'select from where group by order by' as s1,
       'it''s a ''quoted'' word' as s2,
       E'line\nbreak\' still inside' as s3,
       "Mixed Case ""Ident""" as s4,
       `backtick -- not a comment` as s5,
       [bracket; ident] as s6,
       $$dollar 'quoted' -- body; select * from nope$$ as s7,
       $tag$nested $inner$ still tag content; -- nope$tag$ as s8,
       '100% of $1 and :name and ??' as s9
from t where note = 'select' and id = $1;

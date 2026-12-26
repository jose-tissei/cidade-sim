"""Baixa os contornos de prédios do Overture Maps (OSM + Google + Microsoft, ODbL) no bbox da cidade."""
import duckdb
from comum import BBOX, OVERTURE, RAW
x0, y0, x1, y1 = BBOX
c = duckdb.connect()
c.execute("INSTALL httpfs;LOAD httpfs;INSTALL spatial;LOAD spatial;SET s3_region='us-west-2'")
c.execute(f"""COPY (SELECT id, height, num_floors, class, names.primary AS name, sources[1].dataset AS ds,
   sources[1].confidence AS conf, ST_AsWKB(geometry) AS wkb
 FROM read_parquet('s3://overturemaps-us-west-2/release/{OVERTURE}/theme=buildings/type=building/*', hive_partitioning=1)
 WHERE bbox.xmin BETWEEN {x0} AND {x1} AND bbox.ymin BETWEEN {y0} AND {y1})
 TO '{RAW}/overture.parquet' (FORMAT parquet)""")
print(c.execute(f"SELECT ds, count(*) FROM '{RAW}/overture.parquet' GROUP BY 1 ORDER BY 2 DESC").fetchall())

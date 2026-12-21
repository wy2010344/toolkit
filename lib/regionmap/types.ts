/** 行政区划图册共用的数据结构(服务端与客户端都引用)。 */

export type LngLat = [number, number];

/** 一个线性环(首尾闭合)。 */
export type Ring = LngLat[];

/** 一个多边形:rings[0] 为外环,其余为洞。 */
export type Polygon = Ring[];

/** MultiPolygon:若干多边形。 */
export type MultiPolygon = Polygon[];

/** 下级单位层级:省(仅全国视图出现)、地市、区县、乡镇。 */
export type ChildLevel = "province" | "city" | "county" | "town";

/** 当前层级下的一个下级行政单位(含边界、中心与面积)。 */
export interface DivisionChild {
  code: string;
  name: string;
  level: ChildLevel;
  /** 中心点:省/市/县取政府驻地近似坐标,乡镇为几何中心(多边形内部点)。 */
  center: LngLat;
  /** 面积(km²,按纬度修正的平面近似)。 */
  areaKm2: number;
  polys: MultiPolygon;
  /** 仅乡镇:下辖村/社区点位数。 */
  villageCount?: number;
}

/** 村级点位(村委会 / 社区居委会位置,来自地理编码,非村界)。 */
export interface VillagePoint {
  name: string;
  town: string;
  lon: number;
  lat: number;
}

export interface AreaResponse {
  code: string;
  source: "datav" | "ruiduobao";
  children: DivisionChild[];
  villages: VillagePoint[];
  /** 仅全国视图:九段线(DataV 的 100000_JD 要素,不参与选中,只作为装饰绘制)。 */
  decor?: MultiPolygon;
  /** 降级或数据说明。 */
  note?: string;
}

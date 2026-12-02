"""CC-28 (HU-82, CP-78): el motor de cálculo con la configuración de ejemplo de la solicitud (sección 5.6).

Sin base de datos: la tarifa y los datos del viaje se arman a mano, con pórticos y distancias sintéticos.
"""

import random
from dataclasses import replace
from datetime import date, datetime, time

import pytest

from apps.tarifas.calculo import (
    SANTIAGO,
    DatosViaje,
    Lugar,
    Peajes,
    PrecioFijo,
    Recargo,
    RecargoManual,
    Regla,
    Tarifa,
    cotizar,
    porcentaje,
    redondear,
)

VAN, SEDAN, CONVENIO_B = 1, 2, 7
SANTIAGO_C, PROVIDENCIA, LAS_CONDES, MAIPU, PUDAHUEL, LAMPA = (
    "13101",
    "13123",
    "13114",
    "13119",
    "13124",
    "13302",
)

PRECIOS = (
    PrecioFijo(1, Lugar(zona="Aeropuerto"), Lugar(comuna=SANTIAGO_C), 17000),
    PrecioFijo(
        2, Lugar(zona="Aeropuerto"), Lugar(comuna=PROVIDENCIA), 20000, nombre="Aeropuerto → Providencia"
    ),
    PrecioFijo(3, Lugar(zona="Aeropuerto"), Lugar(zona="Oriente"), 23000),
    PrecioFijo(4, Lugar(zona="Aeropuerto"), Lugar(zona="Oriente"), 32000, categoria_id=VAN),
    PrecioFijo(5, Lugar(zona="Aeropuerto"), Lugar(comuna=MAIPU), 16000),
    PrecioFijo(6, Lugar(zona="Aeropuerto"), Lugar(comuna=PUDAHUEL), 12000),
    PrecioFijo(7, Lugar(zona="Terminal Sur"), Lugar(zona="Centro"), 9000, ambos_sentidos=False),
)
REGLAS = (
    Regla(
        11,
        "Convenio B",
        "HEREDADA",
        {"porcentaje": -10},
        orden=1,
        pasa_sobre_precios_fijos=True,
        condiciones=({"dato": "convenio", "operador": "es", "valor": CONVENIO_B},),
    ),
    Regla(
        12,
        "Van grande",
        "KM_TIEMPO",
        {"banderazo": 1800, "por_km": 1000, "por_minuto": 200},
        orden=2,
        minimo=12000,
        condiciones=(
            {"dato": "categoria", "operador": "es", "valor": VAN},
            {"dato": "pasajeros", "operador": "mayor_igual", "valor": 5},
        ),
    ),
    Regla(
        13,
        "Por hora",
        "POR_HORA",
        {"por_hora": 18000, "minimo_horas": 2},
        orden=3,
        pasa_sobre_precios_fijos=True,
        condiciones=({"dato": "tipo_reserva", "operador": "es", "valor": "POR_HORA"},),
    ),
    Regla(
        14,
        "Larga distancia",
        "TRAMOS",
        {
            "tramos": [
                {"desde_km": 0, "hasta_km": 40, "por_km": 1000},
                {"desde_km": 40, "hasta_km": None, "por_km": 700},
            ]
        },
        orden=4,
        condiciones=({"dato": "distancia_km", "operador": "mayor", "valor": 40},),
    ),
    Regla(
        15,
        "Fiestas Patrias",
        "HEREDADA",
        {"porcentaje": 15},
        orden=5,
        condiciones=({"dato": "fecha", "operador": "entre", "valor": ["09-17", "09-20"]},),
    ),
    Regla(
        99,
        "Regla general",
        "KM_TIEMPO",
        {"banderazo": 1500, "por_km": 700, "por_minuto": 150},
        es_general=True,
        minimo=6000,
    ),
)
RECARGOS = {
    21: Recargo(
        21,
        "Nocturno",
        "PORCENTAJE",
        20,
        "AUTOMATICO",
        orden=1,
        condiciones=({"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]},),
    ),
    22: Recargo(
        22,
        "Retiro en aeropuerto",
        "FIJO",
        3000,
        "AUTOMATICO",
        orden=2,
        condiciones=({"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"},),
    ),
    23: Recargo(
        23, "Maleta extra", "POR_UNIDAD", 1000, "AUTOMATICO", unidad="MALETAS", cantidad_incluida=2, orden=3
    ),
    24: Recargo(24, "Silla de bebé", "FIJO", 3000, "DESPACHO", orden=4),
}
PEAJES = Peajes(
    modo="ESTIMADOS",
    paga="PASAJERO",
    porticos={
        31: ("P1", 1040, 1560, 2080),
        32: ("P2", 1040, 1560, 2080),
        33: ("P3", 1040, 1560, 2080),
        34: ("P4", 520, 780, 1040),
    },
    tramos=(
        ("Aeropuerto", "Oriente", (31, 32, 33)),
        ("Aeropuerto", "Z-Providencia", (31, 32, 33)),
        ("Z-Providencia", "Z-Maipu", (31, 34)),
        ("Norte", "Centro", (31, 32)),
    ),
    franjas=(
        ((0, 1, 2, 3, 4), time(7), time(9), "PUNTA"),
        ((0, 1, 2, 3, 4), time(8), time(8, 30), "SATURACION"),
    ),
)
TARIFA = Tarifa(1, 1, REGLAS, PRECIOS, RECARGOS, PEAJES, redondeo=500)


def momento(texto: str) -> datetime:
    return datetime.fromisoformat(texto).replace(tzinfo=SANTIAGO)


def viaje(**datos) -> DatosViaje:
    return DatosViaje(**{"momento": momento("2026-11-10T15:30"), **datos})


AEROPUERTO = {"origen_comuna": PUDAHUEL, "origen_zonas": frozenset({"Aeropuerto"})}
A_PROVIDENCIA = {**AEROPUERTO, "destino_comuna": PROVIDENCIA, "destino_zonas": frozenset({"Z-Providencia"})}
LAMPA_SANTIAGO = {
    "origen_comuna": LAMPA,
    "origen_zonas": frozenset({"Norte"}),
    "destino_comuna": SANTIAGO_C,
    "destino_zonas": frozenset({"Centro"}),
    "metros": 31400,
    "minutos": 38,
}


def montos(c) -> list[tuple[str, int]]:
    return [(linea.concepto, linea.monto) for linea in c.lineas]


class TestCasosDeEjemplo:
    def test_aeropuerto_las_condes_de_noche_con_maleta_y_peajes(self):
        c = cotizar(
            viaje(
                **AEROPUERTO,
                destino_comuna=LAS_CONDES,
                destino_zonas=frozenset({"Oriente"}),
                momento=momento("2026-11-10T23:10"),
                categoria_id=SEDAN,
                maletas=3,
            ),
            TARIFA,
        )
        assert (c.origen, c.referencia_id) == ("PRECIO_FIJO", 3)
        assert montos(c) == [
            ("Precio por ruta", 23000),
            ("Nocturno", 4600),
            ("Retiro en aeropuerto", 3000),
            ("Maleta extra", 1000),
            ("Redondeo", 400),
            ("Peajes", 3120),
        ]
        assert (c.subtotal, c.peajes, c.total) == (32000, 3120, 35120)
        assert next(linea for linea in c.lineas if linea.tipo == "REDONDEO").visible_pasajero is False

    def test_aeropuerto_providencia_de_noche(self):
        # La solicitud dice 21:40, pero el nocturno rige de 22:00 a 06:00 (a esa hora no aplica): 22:40.
        c = cotizar(viaje(**A_PROVIDENCIA, momento=momento("2026-11-10T22:40"), maletas=3), TARIFA)
        assert c.nombre == "Aeropuerto → Providencia"
        assert (c.subtotal, c.total) == (28000, 31120)
        sin_nocturno = cotizar(viaje(**A_PROVIDENCIA, momento=momento("2026-11-10T21:40"), maletas=3), TARIFA)
        assert sin_nocturno.subtotal == 24000

    def test_van_con_seis_pasajeros_y_silla_de_bebe(self):
        c = cotizar(
            viaje(
                origen_comuna=PROVIDENCIA,
                origen_zonas=frozenset({"Z-Providencia"}),
                destino_comuna=MAIPU,
                destino_zonas=frozenset({"Z-Maipu"}),
                categoria_id=VAN,
                pasajeros=6,
                metros=18200,
                minutos=34,
                momento=momento("2026-11-10T10:00"),
                manuales=(RecargoManual(24),),
            ),
            TARIFA,
        )
        assert (c.origen, c.nombre) == ("REGLA", "Van grande")
        assert montos(c) == [
            ("Van grande", 26800),
            ("Silla de bebé", 3000),
            ("Redondeo", 200),
            ("Peajes", 1560),
        ]
        assert c.total == 31560
        assert (
            next(linea for linea in c.lineas if linea.concepto == "Silla de bebé").aplicado_por == "DESPACHO"
        )

    def test_servicio_por_hora(self):
        c = cotizar(
            viaje(
                origen_comuna=PROVIDENCIA,
                tipo_reserva="POR_HORA",
                minutos_contratados=180,
                momento=momento("2026-11-10T10:00"),
            ),
            TARIFA,
        )
        assert (c.nombre, c.total) == ("Por hora", 54000)
        corto = cotizar(
            viaje(origen_comuna=PROVIDENCIA, tipo_reserva="POR_HORA", minutos_contratados=50), TARIFA
        )
        assert corto.total == 36000  # mínimo 2 horas

    def test_lampa_santiago_con_la_regla_general(self):
        c = cotizar(viaje(**LAMPA_SANTIAGO), TARIFA)
        assert (c.origen, c.base) == ("GENERAL", 29180)
        assert (c.subtotal, c.total) == (29500, 31580)

    def test_convenio_b_sobre_el_precio_fijo(self):
        c = cotizar(viaje(**A_PROVIDENCIA, convenio_id=CONVENIO_B), TARIFA)
        assert (c.nombre, c.base) == ("Convenio B", 18000)
        assert montos(c) == [("Convenio B", 18000), ("Retiro en aeropuerto", 3000), ("Peajes", 3120)]
        assert (c.subtotal, c.total) == (21000, 24120)

    def test_peajes_que_paga_la_empresa_no_suman_al_cobro(self):
        tarifa = replace(TARIFA, peajes=replace(PEAJES, paga="EMPRESA"))
        c = cotizar(viaje(**LAMPA_SANTIAGO), tarifa)
        assert (c.subtotal, c.peajes, c.total, c.peajes_al_pasajero) == (29500, 2080, 29500, 0)
        assert ("Peajes", 2080) in montos(c)

    def test_sesenta_km_por_tramos(self):
        c = cotizar(viaje(origen_comuna=LAMPA, destino_comuna=SANTIAGO_C, metros=60000, minutos=70), TARIFA)
        assert (c.nombre, c.base, c.total) == ("Larga distancia", 54000, 54000)

    def test_fiestas_patrias_no_pasa_sobre_el_precio_fijo(self):
        c = cotizar(viaje(**A_PROVIDENCIA, momento=momento("2026-09-18T15:30")), TARIFA)
        assert (c.origen, c.base, c.subtotal) == ("PRECIO_FIJO", 20000, 23000)
        # Sin precio fijo, la regla de las fechas sí aplica sobre la general.
        c = cotizar(viaje(**LAMPA_SANTIAGO, momento=momento("2026-09-18T15:30")), TARIFA)
        assert (c.nombre, c.base) == ("Fiestas Patrias", porcentaje(29180, 115))


class TestReglasDeEleccion:
    def test_precio_de_la_categoria_gana_sobre_todos(self):
        destino = {"destino_comuna": LAS_CONDES, "destino_zonas": frozenset({"Oriente"})}
        assert cotizar(viaje(**AEROPUERTO, **destino, categoria_id=VAN), TARIFA).referencia_id == 4
        assert cotizar(viaje(**AEROPUERTO, **destino), TARIFA).referencia_id == 3

    def test_sentido_inverso_y_solo_ida(self):
        vuelta = {
            "origen_comuna": PROVIDENCIA,
            "destino_comuna": PUDAHUEL,
            "destino_zonas": frozenset({"Aeropuerto"}),
        }
        assert cotizar(viaje(**vuelta), TARIFA).referencia_id == 2
        ida = {
            "origen_zonas": frozenset({"Terminal Sur"}),
            "destino_zonas": frozenset({"Centro"}),
            "metros": 5000,
            "minutos": 12,
        }
        assert cotizar(viaje(**ida), TARIFA).referencia_id == 7
        vuelta = {
            "origen_zonas": frozenset({"Centro"}),
            "destino_zonas": frozenset({"Terminal Sur"}),
            "metros": 5000,
            "minutos": 12,
        }
        assert cotizar(viaje(**vuelta), TARIFA).origen == "GENERAL"

    def test_la_comuna_es_mas_especifica_que_la_zona(self):
        precios = (
            PrecioFijo(1, Lugar(zona="Aeropuerto"), Lugar(zona="Oriente"), 23000),
            PrecioFijo(2, Lugar(zona="Aeropuerto"), Lugar(comuna=LAS_CONDES), 21000),
        )
        tarifa = replace(TARIFA, precios=precios)
        c = cotizar(
            viaje(**AEROPUERTO, destino_comuna=LAS_CONDES, destino_zonas=frozenset({"Oriente"})), tarifa
        )
        assert c.referencia_id == 2

    def test_sin_precios_fijos_y_regla_inactiva_o_fuera_de_vigencia(self):
        assert (
            cotizar(
                viaje(**A_PROVIDENCIA, metros=20000, minutos=30), replace(TARIFA, usar_precios_fijos=False)
            ).origen
            == "GENERAL"
        )
        reglas = tuple(replace(r, activa=False) if r.id == 11 else r for r in REGLAS)
        assert (
            cotizar(viaje(**A_PROVIDENCIA, convenio_id=CONVENIO_B), replace(TARIFA, reglas=reglas)).base
            == 20000
        )
        reglas = tuple(replace(r, vigente_hasta=date(2026, 1, 1)) if r.id == 11 else r for r in REGLAS)
        assert (
            cotizar(viaje(**A_PROVIDENCIA, convenio_id=CONVENIO_B), replace(TARIFA, reglas=reglas)).base
            == 20000
        )

    def test_sin_km_queda_por_calcular(self):
        c = cotizar(viaje(origen_comuna=LAMPA, destino_comuna=SANTIAGO_C), TARIFA)
        assert (c.origen, c.total, c.por_calcular) == (None, 0, "Faltan los km del viaje.")
        assert (
            cotizar(viaje(origen_comuna=LAMPA, metros=1000), TARIFA).por_calcular
            == "Faltan los minutos del viaje."
        )
        assert "horas" in cotizar(viaje(tipo_reserva="POR_HORA"), TARIFA).por_calcular

    def test_maximo_descuento_redondeo_propio_y_recargos_asociados(self):
        regla = Regla(
            40,
            "Ejecutiva",
            "FIJO",
            {"precio": 50000},
            maximo=40000,
            redondeo=1000,
            pasa_sobre_precios_fijos=True,
            descuento_tipo="MONTO",
            descuento_valor=1500,
            recargos=(24,),
            condiciones=({"dato": "canal", "operador": "es", "valor": "TELEFONO"},),
        )
        tarifa = replace(TARIFA, reglas=(regla, *REGLAS))
        c = cotizar(
            viaje(**A_PROVIDENCIA, canal="TELEFONO", maletas=5, momento=momento("2026-11-10T23:00")), tarifa
        )
        # Solo se suman los recargos asociados a la regla: ni el nocturno ni el retiro ni las maletas.
        assert montos(c) == [
            ("Ejecutiva", 40000),
            ("Descuento de «Ejecutiva»", -1500),
            ("Redondeo", 500),
            ("Peajes", 3120),
        ]
        assert (c.descuento, c.subtotal) == (1500, 39000)

    def test_tabla_con_ruta_y_sin_ruta(self):
        filas = [{"origen": {"zona": "Aeropuerto"}, "destino": {"comuna": MAIPU}, "precio": 15000}]
        tabla = Regla(
            41, "Tabla", "TABLA", {"filas": filas, "sin_ruta": "RECHAZAR"}, pasa_sobre_precios_fijos=True
        )
        tarifa = replace(TARIFA, reglas=(tabla, *REGLAS))
        assert cotizar(viaje(**AEROPUERTO, destino_comuna=MAIPU), tarifa).base == 15000
        assert (
            cotizar(
                viaje(origen_comuna=MAIPU, destino_comuna=PUDAHUEL, destino_zonas=frozenset({"Aeropuerto"})),
                tarifa,
            ).base
            == 15000
        )
        assert "tabla" in cotizar(viaje(**A_PROVIDENCIA), tarifa).por_calcular
        general = replace(tabla, parametros={"filas": filas})
        c = cotizar(
            viaje(**A_PROVIDENCIA, metros=20000, minutos=30), replace(TARIFA, reglas=(general, *REGLAS))
        )
        assert (c.nombre, c.base) == ("Tabla", 1500 + 14000 + 4500)


class TestRecargosYPeajes:
    @pytest.mark.parametrize(
        "recargo,datos,esperado",
        [
            (
                Recargo(1, "Espera", "POR_MINUTO", 200, "AUTOMATICO", cantidad_incluida=10),
                {"espera_min": 25},
                3000,
            ),
            (Recargo(1, "Espera", "POR_MINUTO", 200, "AUTOMATICO", cantidad_incluida=10), {}, 0),
            (Recargo(1, "Km extra", "POR_KM", 300, "AUTOMATICO"), {"metros": 10500, "minutos": 1}, 3150),
            (
                Recargo(
                    1,
                    "Pasajero extra",
                    "POR_UNIDAD",
                    2000,
                    "AUTOMATICO",
                    unidad="PASAJEROS",
                    cantidad_incluida=4,
                    tope=3000,
                ),
                {"pasajeros": 7},
                3000,
            ),
        ],
    )
    def test_tipos_y_tope(self, recargo, datos, esperado):
        tarifa = replace(TARIFA, recargos={1: recargo}, redondeo=0, peajes=Peajes())
        c = cotizar(viaje(**A_PROVIDENCIA, **datos), tarifa)
        assert c.recargos == esperado

    def test_costo_real_y_manual_solo_si_no_es_automatico(self):
        recargos = {
            1: Recargo(1, "Estacionamiento", "COSTO_REAL", 0, "CONDUCTOR"),
            2: Recargo(2, "Mascota", "FIJO", 2000, "CONDUCTOR"),
            3: Recargo(
                3,
                "Nocturno",
                "FIJO",
                999,
                "AUTOMATICO",
                condiciones=({"dato": "feriado", "operador": "es", "valor": True},),
            ),
        }
        tarifa = replace(TARIFA, recargos=recargos, redondeo=0, peajes=Peajes())
        manuales = (RecargoManual(1, monto=2500), RecargoManual(2), RecargoManual(3), RecargoManual(99))
        c = cotizar(viaje(**A_PROVIDENCIA, manuales=manuales), tarifa)
        assert [(linea.concepto, linea.monto, linea.aplicado_por) for linea in c.lineas[1:]] == [
            ("Estacionamiento", 2500, "CONDUCTOR"),
            ("Mascota", 2000, "CONDUCTOR"),
        ]
        assert cotizar(viaje(**A_PROVIDENCIA, feriado=True), tarifa).recargos == 999

    def test_franjas_punta_y_saturacion(self):
        lunes = {"destino_comuna": LAS_CONDES, "destino_zonas": frozenset({"Oriente"})}
        peaje = {
            h: cotizar(viaje(**AEROPUERTO, **lunes, momento=momento(f"2026-11-09T{h}")), TARIFA).peajes
            for h in ("07:30", "08:15", "12:00")
        }
        assert peaje == {"07:30": 4680, "08:15": 6240, "12:00": 3120}
        sabado = cotizar(viaje(**AEROPUERTO, **lunes, momento=momento("2026-11-14T08:15")), TARIFA)
        assert sabado.peajes == 3120

    def test_peajes_de_costo_real_fijos_e_incluidos(self):
        real = replace(TARIFA, peajes=Peajes(modo="COSTO_REAL"))
        c = cotizar(viaje(**A_PROVIDENCIA, peajes_reales=1800), real)
        assert (c.peajes, c.lineas[-1].aplicado_por) == (1800, "CONDUCTOR")
        fijo = replace(
            TARIFA,
            peajes=Peajes(
                modo="FIJO",
                monto_fijo=2500,
                condiciones=({"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"},),
            ),
        )
        assert cotizar(viaje(**A_PROVIDENCIA), fijo).peajes == 2500
        assert cotizar(viaje(**LAMPA_SANTIAGO), fijo).peajes == 0
        assert cotizar(viaje(**LAMPA_SANTIAGO), replace(TARIFA, peajes=Peajes())).peajes == 0


class TestCondiciones:
    @pytest.mark.parametrize(
        "condicion,datos,calza",
        [
            (
                {"dato": "origen_comuna", "operador": "no_es", "valor": LAMPA},
                {"origen_comuna": PROVIDENCIA},
                True,
            ),
            (
                {"dato": "destino_comuna", "operador": "en", "valor": [MAIPU, LAMPA]},
                {"destino_comuna": LAMPA},
                True,
            ),
            (
                {"dato": "destino_zona", "operador": "no_en", "valor": ["Oriente"]},
                {"destino_zonas": frozenset({"Centro"})},
                True,
            ),
            ({"dato": "maletas", "operador": "menor", "valor": 2}, {"maletas": 2}, False),
            ({"dato": "maletas", "operador": "menor_igual", "valor": 2}, {"maletas": 2}, True),
            ({"dato": "pasajeros", "operador": "igual", "valor": 3}, {"pasajeros": 3}, True),
            ({"dato": "pasajeros", "operador": "entre", "valor": [2, 4]}, {"pasajeros": 5}, False),
            (
                {"dato": "dia_semana", "operador": "en", "valor": [5, 6]},
                {"momento": momento("2026-11-14T10:00")},
                True,
            ),
            (
                {"dato": "horario", "operador": "entre", "valor": ["09:00", "18:00"]},
                {"momento": momento("2026-11-14T18:00")},
                False,
            ),
            (
                {"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]},
                {"momento": momento("2026-11-14T05:59")},
                True,
            ),
            (
                {"dato": "fecha", "operador": "entre", "valor": ["12-24", "01-02"]},
                {"momento": momento("2027-01-01T10:00")},
                True,
            ),
            (
                {"dato": "fecha", "operador": "entre", "valor": ["2026-11-01", "2026-11-30"]},
                {"momento": momento("2026-12-01T10:00")},
                False,
            ),
            ({"dato": "convenio", "operador": "existe", "valor": False}, {}, True),
            ({"dato": "convenio", "operador": "no_es", "valor": 3}, {"convenio_id": 3}, False),
            ({"dato": "canal", "operador": "en", "valor": ["WEB", "CONVENIO"]}, {"canal": "WEB"}, True),
            ({"dato": "categoria", "operador": "no_es", "valor": VAN}, {}, True),
            ({"dato": "inexistente", "operador": "es", "valor": 1}, {}, False),
        ],
    )
    def test_cada_dato(self, condicion, datos, calza):
        from apps.tarifas.calculo import calza as evaluar

        assert evaluar(condicion, viaje(**datos)) is calza

    def test_la_hora_se_lee_en_santiago(self):
        from datetime import UTC

        from apps.tarifas.calculo import calza as evaluar

        nocturno = {"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}
        # 02:30 UTC del 11-11 son las 23:30 del 10-11 en Santiago (verano, UTC-3).
        assert evaluar(nocturno, viaje(momento=datetime(2026, 11, 11, 2, 30, tzinfo=UTC)))


class TestPropiedades:
    def test_redondear_es_idempotente_y_hacia_arriba(self):
        for monto in (0, 1, 499, 500, 501, 29180, 31600):
            for paso in (0, 100, 500):
                una = redondear(monto, paso)
                assert una >= monto and redondear(una, paso) == una
                assert paso == 0 or una % paso == 0
        assert redondear(-50, 500) == 0

    def test_el_total_nunca_es_negativo_ni_depende_de_nada_mas(self):
        azar = random.Random(28)
        for _ in range(300):
            datos = viaje(
                **(AEROPUERTO if azar.random() < 0.5 else {"origen_comuna": LAMPA}),
                destino_comuna=azar.choice([PROVIDENCIA, LAS_CONDES, MAIPU, SANTIAGO_C]),
                metros=azar.randint(0, 90000),
                minutos=azar.randint(0, 150),
                pasajeros=azar.randint(1, 7),
                maletas=azar.randint(0, 6),
                categoria_id=azar.choice([None, VAN, SEDAN]),
                convenio_id=azar.choice([None, CONVENIO_B]),
                momento=momento(
                    f"2026-{azar.randint(1, 12):02d}-{azar.randint(1, 28):02d}T{azar.randint(0, 23):02d}:15"
                ),
            )
            primera = cotizar(datos, TARIFA)
            assert primera.total >= 0 and primera.subtotal % 500 == 0
            assert primera.total == primera.subtotal + primera.peajes
            assert sum(linea.monto for linea in primera.lineas) == primera.total
            assert cotizar(datos, TARIFA) == primera

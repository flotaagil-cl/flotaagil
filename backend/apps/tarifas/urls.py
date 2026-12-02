from django.urls import path
from rest_framework.routers import SimpleRouter

from . import plantillas, simulacion, views

router = SimpleRouter()
router.register("zonas", views.ZonaViewSet, basename="tarifa-zona")
router.register("recargos", views.RecargoViewSet, basename="tarifa-recargo")
router.register("precios-fijos", views.PrecioFijoViewSet, basename="tarifa-precio")
router.register("reglas", views.ReglaViewSet, basename="tarifa-regla")
router.register("porticos", views.PorticoViewSet, basename="tarifa-portico")
router.register("tramos-peaje", views.TramoPeajeViewSet, basename="tarifa-tramo")
router.register("franjas-peaje", views.FranjaPeajeViewSet, basename="tarifa-franja")
router.register("feriados", views.FeriadoViewSet, basename="tarifa-feriado")

urlpatterns = [
    path("", views.ResumenView.as_view(), name="tarifas"),
    path("borrador/", views.BorradorView.as_view(), name="tarifas-borrador"),
    path("versiones/", views.VersionesView.as_view(), name="tarifas-versiones"),
    path("comunas/", views.ComunasView.as_view(), name="tarifas-comunas"),
    path("geocercas/", views.GeocercasView.as_view(), name="tarifas-geocercas"),
    path("validar/", simulacion.ValidarView.as_view(), name="tarifas-validar"),
    path("avisos/aceptar/", simulacion.AceptarAvisoView.as_view(), name="tarifas-aceptar-aviso"),
    path("plantilla/", plantillas.PlantillaView.as_view(), name="tarifas-plantilla"),
    path("reglas/ejemplo/", simulacion.EjemploReglaView.as_view(), name="tarifas-regla-ejemplo"),
    path("simular/", simulacion.SimularView.as_view(), name="tarifas-simular"),
    path("precio-estimado/", simulacion.PrecioEstimadoView.as_view(), name="tarifas-precio-estimado"),
    path("publicar/", simulacion.PublicarView.as_view(), name="tarifas-publicar"),
    path(
        "programada/cancelar/",
        simulacion.CancelarProgramadaView.as_view(),
        name="tarifas-cancelar-programada",
    ),
    path("politica-peajes/", views.PoliticaPeajesView.as_view(), name="tarifas-politica-peajes"),
    path("politica-cobro/", views.PoliticaCobroView.as_view(), name="tarifas-politica-cobro"),
    *router.urls,
]

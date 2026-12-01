from django.urls import path
from rest_framework.routers import SimpleRouter

from . import views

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
    path("politica-peajes/", views.PoliticaPeajesView.as_view(), name="tarifas-politica-peajes"),
    path("politica-cobro/", views.PoliticaCobroView.as_view(), name="tarifas-politica-cobro"),
    *router.urls,
]

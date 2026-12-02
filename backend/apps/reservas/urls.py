from django.urls import path
from rest_framework.routers import SimpleRouter

from . import cobro
from .conversaciones import ConversacionViewSet
from .indicadores import IndicadoresView
from .reporte_excel import ReporteExcelView
from .reportes import OpcionesReporteView, ReporteCsvView, ReporteView
from .views import ViajeViewSet

router = SimpleRouter()
router.register("viajes", ViajeViewSet, basename="viaje")
router.register("conversaciones", ConversacionViewSet, basename="conversacion")

urlpatterns = [
    path("indicadores/", IndicadoresView.as_view(), name="indicadores"),
    # CC-28 (HU-83): precio del viaje, precio manual y ajustes del conductor.
    path("viajes/<int:pk>/cotizacion/", cobro.CotizacionView.as_view(), name="viaje-cotizacion"),
    path("viajes/<int:pk>/precio-manual/", cobro.PrecioManualView.as_view(), name="viaje-precio-manual"),
    path("viajes/<int:pk>/ajustes/<int:linea>/", cobro.ResolverAjusteView.as_view(), name="viaje-ajuste"),
    path(
        "viajes/<int:pk>/lineas/<int:linea>/comprobante/",
        cobro.ComprobanteLineaView.as_view(),
        name="viaje-comprobante",
    ),
    path("ajustes-pendientes/", cobro.AjustesPendientesView.as_view(), name="ajustes-pendientes"),
    path("reportes/opciones/", OpcionesReporteView.as_view(), name="reporte-opciones"),
    path("reportes/excel/", ReporteExcelView.as_view(), name="reporte-excel"),  # CC-28 (HU-88)
    path("reportes/<slug:tipo>/", ReporteView.as_view(), name="reporte"),
    path("reportes/<slug:tipo>/csv/", ReporteCsvView.as_view(), name="reporte-csv"),
    *router.urls,
]

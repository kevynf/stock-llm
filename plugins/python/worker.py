import base64
import importlib.util
import io
import json
import sys

output = sys.stdout
sys.stdout = sys.stderr
session = None


def bao(command, params):
    global session
    import baostock as sdk
    from baostock.common import context
    from baostock.common.contants import BSERR_NO_LOGIN, BSERR_RECVSOCK_FAIL

    methods = {
        "universe": sdk.query_all_stock,
        "calendar": sdk.query_trade_dates,
        "bars": sdk.query_history_k_data_plus,
    }
    for attempt in range(2):
        if session is None:
            if sdk.login().error_code != "0":
                raise RuntimeError("login")
            context.default_socket.settimeout(10)
            session = sdk
        result = methods[command](**params)
        if result.error_code in (BSERR_NO_LOGIN, BSERR_RECVSOCK_FAIL) and not attempt:
            context.default_socket.close()
            session = None
            continue
        if result.error_code != "0":
            raise RuntimeError("query")
        rows = []
        while result.next():
            rows.append(dict(zip(result.fields, result.get_row_data(), strict=True)))
        if result.error_code != "0":
            raise RuntimeError("page")
        if command == "universe":
            from baostock.common.contants import BAOSTOCK_PER_PAGE_COUNT

            if len(result.data) == BAOSTOCK_PER_PAGE_COUNT:
                raise RuntimeError("page")
        return rows


def invoke(command, params):
    if command == "installed":
        return {name: importlib.util.find_spec(name) is not None for name in ("akshare", "baostock", "pypdf")}
    if command == "pdf":
        from pypdf import PdfReader

        with PdfReader(io.BytesIO(base64.b64decode(params["content"], validate=True))) as reader:
            if reader.is_encrypted:
                raise ValueError("encrypted")
            if len(reader.pages) > 1000:
                raise ValueError("limit")
            pages = []
            size = 0
            for page in reader.pages:
                text = (page.extract_text() or "").replace("\x00", "")
                size += len(text.encode("utf-8"))
                if size > 8 * 1024 * 1024:
                    raise ValueError("limit")
                pages.append(text)
            return pages
    if command in ("spot", "notices"):
        import akshare as sdk
        import pandas

        with pandas.option_context("mode.string_storage", "python"):
            if command == "spot":
                fetch = getattr(sdk, "stock_zh_a_spot_sina", None) or sdk.stock_zh_a_spot
            else:
                fetch = sdk.stock_zh_a_disclosure_report_cninfo
            frame = fetch(**params)
        return json.loads(frame.to_json(orient="records", date_format="iso", force_ascii=False))
    return bao(command, params)


try:
    for line in sys.stdin:
        try:
            request = json.loads(line)
            response = {"data": invoke(request["command"], request["params"])}
            message = json.dumps(response, ensure_ascii=False, allow_nan=False)
        except ImportError:
            message = '{"error":"missing"}'
        except Exception as error:
            reason = str(error) if str(error) in ("encrypted", "limit") else "failed"
            message = json.dumps({"error": reason})
        print(message, file=output, flush=True)
finally:
    if session is not None:
        session.logout()

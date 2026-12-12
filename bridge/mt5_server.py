"""Same-origin, local-only FxTra UI + order gateway for a logged-in MT5 desktop.

Build the web UI first. See README.md for requirements and safeguards.
"""
import argparse
from collections import deque
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import math
import mimetypes
from pathlib import Path
import secrets
import time
from urllib.parse import urlsplit

DIST = Path(__file__).resolve().parents[1] / 'dist'
MAGIC = 609410
FRAMES = {60: 'M1', 120: 'M2', 180: 'M3', 300: 'M5', 600: 'M10', 900: 'M15',
          1800: 'M30', 3600: 'H1', 7200: 'H2', 14400: 'H4', 28800: 'H8', 86400: 'D1'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def category(info):
    path = info.path.lower()
    for key, names in [('Synthetic', ['synthetic', 'derived', 'volatility', 'boom', 'crash', 'jump index', 'step index']),
                       ('Baskets', ['basket']), ('Crypto', ['crypto']), ('ETFs', ['etf']),
                       ('Commodities', ['metal', 'commodit', 'energ', 'xau', 'xag', 'oil']),
                       ('Stock indices', ['indices', 'index']), ('Stocks', ['stocks', 'shares', 'equities']),
                       ('Forex', ['forex', 'fx'])]:
        if any(word in path for word in names):
            return key
    return info.path.split('\\')[0] or 'Other'


def instrument(info):
    group = category(info)
    name = info.name
    if group == 'Forex' and len(name) == 6:
        name = name[:3] + '/' + name[3:]
    size = info.trade_tick_size or info.point
    return dict(id=info.name, name=name, category=group, group=info.path.rsplit('\\', 1)[0],
                digits=info.digits, tickSize=size, lotMin=info.volume_min, lotMax=info.volume_max,
                lotStep=info.volume_step, contractSize=info.trade_contract_size,
                valuePerUnit=(info.trade_tick_value_loss or info.trade_tick_value) / size if size else 0)


class Terminal:
    def __init__(self, mt, allow_real=False, offset=0, deviation=20):
        self.mt = mt
        self.offset = offset
        self.deviation = deviation
        account = mt.account_info()
        require(account, 'Sign in to Deriv MT5 before starting the bridge.')
        self.real = account.trade_mode != mt.ACCOUNT_TRADE_MODE_DEMO
        require(not self.real or allow_real, 'Real account blocked. Use demo, or explicitly enable --allow-real.')
        self.identity = (account.login, account.server, account.trade_mode, account.currency)
        self.used = deque(maxlen=10000)
        self.allowed = {}

    def account(self):
        a = self.mt.account_info()
        require(a and (a.login, a.server, a.trade_mode, a.currency) == self.identity,
                'MT5 account changed. Restart the bridge and reconnect.')
        require(self.mt.terminal_info().connected, 'MT5 terminal offline.')
        return a

    def row(self, p, pending=False):
        mt = self.mt
        side = 'buy' if p.type in (mt.ORDER_TYPE_BUY, mt.ORDER_TYPE_BUY_LIMIT, mt.ORDER_TYPE_BUY_STOP,
                                   mt.ORDER_TYPE_BUY_STOP_LIMIT) else 'sell'
        kind = 'limit' if p.type in (mt.ORDER_TYPE_BUY_LIMIT, mt.ORDER_TYPE_SELL_LIMIT) else 'stop'
        return dict(id=str(p.ticket), symbol=p.symbol, platform='MT5', mode='Auto' if p.magic == MAGIC + 1 else 'Manual',
                    side=side, kind=kind if pending else 'market', entry=p.price_open, price=p.price_current,
                    size=p.volume_current if pending else p.volume, status='pending' if pending else 'open',
                    sl=p.sl or None, tp=p.tp or None, profit=0 if pending else p.profit + p.swap,
                    opened=(p.time_setup if pending else p.time) - self.offset, canClose=True)

    def book(self):
        mt = self.mt
        a = self.account()
        account = dict(id=str(a.login), server=a.server, source='mt5', real=self.real, currency=a.currency,
                       balance=a.balance, equity=a.equity, freeMargin=a.margin_free, leverage=a.leverage)
        pos, orders = mt.positions_get(), mt.orders_get()
        require(pos is not None and orders is not None, 'MT5 could not read positions.')
        positions = [self.row(p) for p in pos] + [self.row(p, True) for p in orders]
        end = datetime.now(timezone.utc) + timedelta(seconds=self.offset + 60)
        deals = mt.history_deals_get(end - timedelta(days=30), end) or []
        history = []
        entries = {}
        for d in deals:
            if d.type not in (mt.DEAL_TYPE_BUY, mt.DEAL_TYPE_SELL):
                continue
            if d.entry == mt.DEAL_ENTRY_IN:
                entries[d.position_id] = d
                continue
            opened = entries.get(d.position_id)
            history.append(dict(id=str(d.ticket), symbol=d.symbol, platform='MT5', status='closed', kind='market',
                                mode='Auto' if opened and opened.magic == MAGIC + 1 else 'Manual',
                                side='sell' if d.type == mt.DEAL_TYPE_BUY else 'buy', entry=opened.price if opened else 0,
                                price=d.price, size=d.volume, profit=d.profit + d.swap + d.commission + d.fee,
                                opened=(opened.time if opened else d.time) - self.offset, closed=d.time - self.offset,
                                canClose=False, reason='Exit deal'))
        self.account()
        return dict(account=account, positions=positions, history=history[-100:][::-1])

    def snapshot(self, data):
        mt = self.mt
        frame = FRAMES.get(data['frame'])
        ids = data['ids']
        require(frame and isinstance(ids, list) and len(ids) <= 20, 'Invalid watchlist.')
        rates, quotes = {}, {}
        for symbol in ids:
            if symbol not in self.allowed or not mt.symbol_select(symbol, True):
                continue
            q = mt.symbol_info_tick(symbol)
            if not q or not q.bid or not q.ask:
                continue
            quotes[symbol] = dict(bid=q.bid, ask=q.ask, price=q.bid, time=q.time - self.offset)
            if data.get('history'):
                bars = mt.copy_rates_from_pos(symbol, getattr(mt, 'TIMEFRAME_' + frame), 0, 320)
                if bars is not None:
                    rates[symbol] = [dict(time=int(b['time']) - self.offset, open=float(b['open']), high=float(b['high']),
                                          low=float(b['low']), close=float(b['close']), volume=int(b['tick_volume'])) for b in bars]
        return dict(book=self.book(), quotes=quotes, series=rates)

    def fill(self, info):
        mt = self.mt
        if info.filling_mode & 1:
            return mt.ORDER_FILLING_FOK
        if info.filling_mode & 2:
            return mt.ORDER_FILLING_IOC
        return mt.ORDER_FILLING_RETURN

    def price(self, symbol, buy):
        q = self.mt.symbol_info_tick(symbol)
        require(q and abs(time.time() - (q.time - self.offset)) < 12 and 0 < q.bid <= q.ask,
                'No fresh bid/ask. Check trading hours and the configured server time offset.')
        return q.ask if buy else q.bid

    def prepare(self, order):
        mt, a = self.mt, self.account()
        symbol, kind, volume, side = (order[k] for k in ('symbol', 'kind', 'size', 'side'))
        require(symbol in self.allowed and order['platform'] == 'MT5' and side in ('buy', 'sell') and
                kind in ('market', 'limit', 'stop') and order['mode'] in ('Auto', 'Semi-auto', 'Manual'), 'Invalid MT5 order.')
        info = mt.symbol_info(symbol)
        require(info and positive(volume) and info.volume_min <= volume <= info.volume_max and
                abs(volume / info.volume_step - round(volume / info.volume_step)) < 1e-6, 'Invalid lot size.')
        buy = side == 'buy'
        price = self.price(symbol, buy)
        entry = order['entry']
        require(positive(entry), 'Missing entry price.')
        if kind == 'market':
            require(abs(entry - price) <= self.deviation * info.point, 'Quote moved. Review a fresh order.')
            entry = price
        else:
            require((entry - price) * (1 if buy else -1) * (1 if kind == 'stop' else -1) > 0, 'Invalid pending price.')
        sl, tp = order.get('sl'), order.get('tp')
        require(sl is None or positive(sl) and (sl < entry if buy else sl > entry), 'Invalid stop loss.')
        require(tp is None or positive(tp) and (tp > entry if buy else tp < entry), 'Invalid take profit.')
        suffix = '' if kind == 'market' else '_' + kind.upper()
        direction = mt.ORDER_TYPE_BUY if buy else mt.ORDER_TYPE_SELL
        risk = mt.order_calc_profit(direction, symbol, volume, entry, sl) if sl else None
        require(not sl or (risk is not None and math.isfinite(risk) and risk < 0), 'Cannot price stop risk.')
        margin = mt.order_calc_margin(direction, symbol, volume, entry)
        require(margin is not None and 0 <= margin <= a.margin_free, 'Margin unavailable or insufficient.')
        auto = order['mode'] == 'Auto'
        if order['mode'] != 'Manual':
            budget = order.get('budget')
            require(kind == 'market' and sl and tp and positive(budget) and -risk <= min(budget, min(a.equity, a.balance) * .02) + 1e-7,
                    'Protected order exceeds the risk cap.')
        if auto:
            require(mt.positions_get() == () and mt.orders_get() == (), 'Auto requires a flat account.')
        req = dict(action=mt.TRADE_ACTION_DEAL if kind == 'market' else mt.TRADE_ACTION_PENDING, symbol=symbol,
                   volume=float(volume), type=getattr(mt, 'ORDER_TYPE_' + side.upper() + suffix),
                   price=float(entry), sl=float(sl or 0), tp=float(tp or 0), magic=MAGIC + int(auto), comment='FxTra',
                   type_time=mt.ORDER_TIME_GTC, deviation=self.deviation,
                   type_filling=self.fill(info) if kind == 'market' else mt.ORDER_FILLING_RETURN)
        return req, dict(entry=entry, margin=margin, risk=-risk if sl else None)

    def close_request(self, data):
        mt, ticket = self.mt, int(data['id'])
        pending = data['status'] == 'pending'
        rows = mt.orders_get(ticket=ticket) if pending else mt.positions_get(ticket=ticket)
        require(rows and len(rows) == 1, 'Position or order not found.')
        p = rows[0]
        row = self.row(p, pending)
        require(p.symbol == data['symbol'] and row['side'] == data['side'] and row['size'] == data['volume'],
                'Position changed. Refresh the portfolio before closing.')
        if pending:
            return dict(action=mt.TRADE_ACTION_REMOVE, order=ticket, symbol=p.symbol)
        buy = p.type == mt.POSITION_TYPE_SELL
        return dict(action=mt.TRADE_ACTION_DEAL, symbol=p.symbol, position=ticket, volume=p.volume,
                    type=mt.ORDER_TYPE_BUY if buy else mt.ORDER_TYPE_SELL, price=self.price(p.symbol, buy),
                    type_filling=self.fill(mt.symbol_info(p.symbol)), deviation=self.deviation,
                    type_time=mt.ORDER_TIME_GTC, magic=MAGIC, comment='FxTra close')

    def handle(self, data):
        mt = self.mt
        self.account()
        action = data['action']
        if action == 'connect':
            symbols = mt.symbols_get()
            require(symbols, 'Could not list MT5 symbols.')
            self.allowed = {s.name: instrument(s) for s in symbols if s.trade_mode in
                            (mt.SYMBOL_TRADE_MODE_FULL, mt.SYMBOL_TRADE_MODE_LONGONLY, mt.SYMBOL_TRADE_MODE_SHORTONLY)
                            and s.volume_step > 0 and not s.custom}
            return dict(markets=list(self.allowed.values()), book=self.book())
        if action == 'snapshot':
            return self.snapshot(data)
        require(action in ('execute', 'preview', 'close'), 'Unknown action.')
        if action == 'close':
            request = self.close_request(data)
        else:
            request, preview = self.prepare(data['order'])
        check = mt.order_check(request)
        require(check and check.retcode == 0, 'MT5 order check: ' + (check.comment if check else 'failed'))
        if action == 'preview':
            return preview
        key = data['requestId']
        require(isinstance(key, str) and len(key) == 36 and key not in self.used, 'Missing or duplicate request.')
        self.used.append(key)
        a = self.account()
        require(a.trade_allowed and a.trade_expert and mt.terminal_info().trade_allowed, 'Trading disabled in MT5.')
        result = mt.order_send(request)
        require(result and result.retcode in (mt.TRADE_RETCODE_DONE, mt.TRADE_RETCODE_PLACED),
                'Check MT5 before retrying: ' + (result.comment if result else 'outcome unknown'))
        return dict(id=str(result.order or result.deal), book=self.book())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, code, payload, content='application/json'):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, allow_nan=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', content)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.derivws.com wss://api.derivws.com; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.headers.get('Host') != self.server.authority:
            return self.respond(403, {})
        path = urlsplit(self.path).path.lstrip('/') or 'index.html'
        file = (DIST / path).resolve()
        if not file.is_relative_to(DIST) or not file.is_file():
            return self.respond(404, {})
        mime = 'text/javascript' if file.suffix == '.js' else mimetypes.guess_type(path)[0]
        self.respond(200, file.read_bytes(), mime or 'application/octet-stream')

    def do_POST(self):
        if (self.path != '/api/mt5' or self.headers.get('Host') != self.server.authority or
                self.headers.get('Origin') != 'http://' + self.server.authority or
                self.headers.get_content_type() != 'application/json' or
                not secrets.compare_digest(self.headers.get('Authorization', '').encode(), self.server.auth)):
            return self.respond(403, {'error': 'Bad pairing key or origin.'})
        try:
            size = int(self.headers['Content-Length'])
            require(0 < size <= 16384, 'Invalid request size.')
            data = json.loads(self.rfile.read(size))
            result = self.server.terminal.handle(data)
            self.respond(200, result)
        except ValueError as error:
            self.respond(400, {'error': str(error)})
        except Exception:
            self.respond(500, {'error': 'Bridge request failed. Check MT5 before retrying.'})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--allow-real', action='store_true')
    parser.add_argument('--port', default=8128, type=int)
    parser.add_argument('--server-offset-hours', default=0, type=int, choices=range(-12, 15))
    args = parser.parse_args()
    require((DIST / 'index.html').is_file(), 'Run npm run build first.')
    import MetaTrader5 as mt5
    require(mt5.initialize(), 'Failed to initialize MT5.')
    try:
        terminal = Terminal(mt5, args.allow_real, args.server_offset_hours * 3600)
        # Serial handler also serializes checks and order submissions. No CORS, no LAN binding.
        with HTTPServer(('127.0.0.1', args.port), Handler) as server:
            key = secrets.token_urlsafe(24)
            server.auth = ('Bearer ' + key).encode()
            server.terminal = terminal
            server.authority = f'127.0.0.1:{server.server_port}'
            print('Open http://' + server.authority, ' | REAL FUNDS' if terminal.real else ' | DEMO')
            print('Local pairing key:', key)
            server.serve_forever()
    finally:
        mt5.shutdown()

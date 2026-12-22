from fastapi.testclient import TestClient
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import orders as module

class Snap:
    def __init__(self, value): self.value, self.exists = value.copy() if value is not None else None, value is not None
    def to_dict(self): return self.value.copy()
class Ref:
    def __init__(self, db, path=()): self.db, self.path, self.id = db, path, path[-1] if path else None
    def collection(self, key): return Ref(self.db, (*self.path, key))
    def document(self, key): return Ref(self.db, (*self.path, key))
    def get(self, transaction=None): return Snap(self.db.records.get(self.path))
    def where(self, field, operator, value):
        assert operator == '=='
        records = [type('Item', (), {'id': path[-1], 'to_dict': lambda self, record=record: record.copy()})()
                   for path, record in self.db.records.items() if len(path) == len(self.path) + 1 and path[:-1] == self.path and record.get(field) == value]
        return type('Query', (), {'stream': lambda self: records})()
class FakeDB(Ref):
    def __init__(self): self.records = {}; super().__init__(self)
    def transaction(self): return self
    def set(self, ref, value): self.records[ref.path] = value.copy()
    def update(self, ref, value): self.records[ref.path].update(value)

def test_requests_and_stock_handover(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(module, 'get_firestore_client', lambda: db)
    monkeypatch.setattr(module, 'ensure_database_writes_enabled', lambda: None)
    monkeypatch.setattr(module.firestore, 'transactional', lambda fn: fn)
    app = create_app()
    principal = Principal(uid='farmer1', role='farmer')
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)
    listing, order = 'a' * 64, 'b' * 32
    db.records[('users', 'owner1')] = {'nursery_details': {'nursery_name': 'Green Nursery'}}
    db.records[('marketplace_listings', listing)] = {'owner_uid':'owner1', 'batch_id':'batch1', 'published':True, 'price_per_plant':4, 'price_per_tray':35, 'minimum_plants':5, 'contact':'12345'}
    batch = ('users', 'owner1', 'nursery_batches', 'batch1')
    shed = ('users', 'owner1', 'nursery_sheds', 'shed1')
    db.records[batch] = {'status':'active', 'shed_id':'shed1', 'crop':'Tomato', 'variety':'A', 'plant_count':30, 'plants_per_tray':10}
    db.records[shed] = {'occupied':30}
    payload = {'request_id':order, 'listing_id':listing, 'quantity':2, 'unit':'tray', 'expected_unit_price':35, 'farmer_name':'Farmer', 'phone':'123456', 'fulfilment':'pickup'}
    response = client.post('/api/v1/marketplace/orders', json=payload)
    assert response.status_code == 201 and response.json()['subtotal'] == 70 and response.json()['plants'] == 20
    assert response.json()['nursery_name'] == 'Green Nursery'
    assert client.get('/api/v1/marketplace/orders').json()[0]['farmer_name'] == 'Farmer'
    assert client.post('/api/v1/marketplace/orders', json=payload).status_code == 201
    assert client.post('/api/v1/marketplace/orders', json={**payload, 'quantity': 1}).status_code == 409
    assert db.records[batch]['plant_count'] == 30
    assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':'delivered'}).status_code == 409
    principal.uid = 'owner2'; principal.role = 'nursery'
    assert client.get('/api/v1/marketplace/orders').json() == []
    assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':'confirmed'}).status_code == 404
    principal.uid = 'owner1'
    assert client.get('/api/v1/marketplace/orders').json()[0]['farmer_name'] == 'Farmer'
    db.records[batch]['plant_count'] = 10
    assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':'confirmed'}).status_code == 409
    db.records[batch]['plant_count'] = 30
    assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':'confirmed'}).status_code == 200
    principal.uid = 'farmer1'; principal.role = 'farmer'
    assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':'confirmed'}).status_code == 409
    principal.uid = 'owner1'; principal.role = 'nursery'
    for status in ('confirmed', 'ready', 'delivered', 'delivered'):
        assert client.patch(f'/api/v1/marketplace/orders/{order}', json={'status':status}).status_code == 200
    assert db.records[batch]['plant_count'] == 10
    assert db.records[shed]['occupied'] == 10

def test_delivery_address_required():
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid='farmer1', role='farmer')
    payload = {'request_id':'b'*32, 'listing_id':'a'*64, 'quantity':1, 'unit':'plant', 'expected_unit_price':4, 'farmer_name':'Farmer', 'phone':'123456', 'fulfilment':'delivery'}
    assert TestClient(app).post('/api/v1/marketplace/orders', json=payload).status_code == 422

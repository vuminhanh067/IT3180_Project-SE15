/**
 * @file review_dr_cod_duplicate_orders.test.ts
 * @description DR review (SE_18 – Vũ Minh Ánh): UC22 – một đơn bị lặp trong cùng phiên nộp COD.
 * Tái hiện lỗi: orderIds = [A, A] → tổng tiền COD và số đơn bị cộng đôi; chống double-spending chỉ kiểm tra CSDL.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CreateCODSettlementUseCase } from '../../src/application/use-cases/cod';
import { CreateOrderUseCase } from '../../src/application/use-cases/orders';
import { AssignOrdersToShipperUseCase, MarkDeliveredUseCase } from '../../src/application/use-cases/shipments';
import { InMemoryCODSettlementRepository, InMemoryOrderRepository, InMemoryHubRepository, InMemoryUserRepository } from './mocks/in-memory-repositories';
import { User } from '../../src/domain/entities/user.entity';
import { Hub } from '../../src/domain/entities/hub.entity';
import { PhoneNumber } from '../../src/domain/value-objects/phone-number.vo';
import { USER_ROLE } from '../../src/domain/constants/roles.constant';
import { USER_STATUS } from '../../src/domain/constants/user-status.constant';
import { HUB_STATUS } from '../../src/domain/constants/hub-status.constant';
import { PAYMENT_BY } from '../../src/domain/constants/payment.constant';
import type { SecurityContext } from '../../src/application/interfaces/security-context.interface';

const manager: SecurityContext = { userId: 'mgr-01', username: 'manager_cg', role: USER_ROLE.HUB_MANAGER, hubId: 'hub-01' };
const shipper: SecurityContext = { userId: 'ship-01', username: 'shipper01', role: USER_ROLE.SHIPPER, hubId: 'hub-01' };

describe('DR review – UC22 CreateCODSettlement với đơn bị lặp', () => {
  let codRepo: InMemoryCODSettlementRepository;
  let orderRepo: InMemoryOrderRepository;
  let hubRepo: InMemoryHubRepository;
  let userRepo: InMemoryUserRepository;
  let orderA: string;
  let orderB: string;

  beforeEach(async () => {
    codRepo = new InMemoryCODSettlementRepository();
    orderRepo = new InMemoryOrderRepository();
    hubRepo = new InMemoryHubRepository();
    userRepo = new InMemoryUserRepository();
    await hubRepo.save(new Hub({
      id: 'hub-01', code: 'HUB-HAN-01', name: 'Trạm Cầu Giấy', address: '10 Cầu Giấy', province: 'Hà Nội',
      district: 'Cầu Giấy', ward: 'Dịch Vọng', phone: PhoneNumber.create('02412345678'), status: HUB_STATUS.ACTIVE,
    }));
    for (const [id, username, role, phone] of [
      ['mgr-01', 'manager_cg', USER_ROLE.HUB_MANAGER, '0900000001'],
      ['ship-01', 'shipper01', USER_ROLE.SHIPPER, '0912345678'],
    ] as const) {
      await userRepo.save(new User({
        id, username, passwordHash: 'pass', fullName: username, email: `${username}@delivery.vn`,
        phone: PhoneNumber.create(phone), role, status: USER_STATUS.ACTIVE, hubId: 'hub-01',
      }));
    }
    const createOrder = new CreateOrderUseCase(orderRepo, hubRepo);
    const ids: string[] = [];
    for (const [i, cod] of [[1, 300000], [2, 200000]] as const) {
      const r = await createOrder.execute({
        currentHubId: 'hub-01', senderName: 'Shop A', senderPhone: '0912345678', senderAddress: 'HN',
        receiverName: `Khách ${i}`, receiverPhone: `098765432${i}`, receiverAddress: 'HN', receiverProvince: 'Hà Nội',
        receiverDistrict: 'Cầu Giấy', weightGram: 500, lengthCm: 10, widthCm: 10, heightCm: 10,
        codAmount: cod, paymentBy: PAYMENT_BY.RECEIVER,
      }, manager);
      assert.equal(r.success, true);
      if (r.success) ids.push(r.data.id);
    }
    [orderA, orderB] = ids;
    await new AssignOrdersToShipperUseCase(orderRepo, userRepo).execute({ orderIds: ids, shipperId: 'ship-01', hubId: 'hub-01' }, manager);
    const deliver = new MarkDeliveredUseCase(orderRepo);
    await deliver.execute({ orderId: orderA, codCollected: 300000, proofImageUrl: 'https://r2.deliveryhub.vn/pod/a.jpg' }, shipper);
    await deliver.execute({ orderId: orderB, codCollected: 200000, proofImageUrl: 'https://r2.deliveryhub.vn/pod/b.jpg' }, shipper);
  });

  it('TC-DR-04: orderIds lặp [A, A, B] không được tính tiền A hai lần', async () => {
    const res = await new CreateCODSettlementUseCase(codRepo, orderRepo, hubRepo, userRepo)
      .execute({ hubId: 'hub-01', orderIds: [orderA, orderA, orderB] }, shipper);
    if (res.success) {
      assert.equal(res.data.totalOrdersCount, 2, `số đơn bị đếm ${res.data.totalOrdersCount}`);
      assert.equal(res.data.totalCodAmount, 500000, `tổng COD bị tính ${res.data.totalCodAmount}`);
    } else {
      assert.match(res.error, /lặp|trùng/i);
    }
  });

  it('TC-DR-05 (hồi quy): danh sách không lặp vẫn tạo phiên đúng 500.000 đ / 2 đơn', async () => {
    const res = await new CreateCODSettlementUseCase(codRepo, orderRepo, hubRepo, userRepo)
      .execute({ hubId: 'hub-01', orderIds: [orderA, orderB] }, shipper);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.totalOrdersCount, 2);
      assert.equal(res.data.totalCodAmount, 500000);
    }
  });
});

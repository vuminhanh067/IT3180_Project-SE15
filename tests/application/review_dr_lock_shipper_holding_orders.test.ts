/**
 * @file review_dr_lock_shipper_holding_orders.test.ts
 * @description DR review (SE_18 – Vũ Minh Ánh): UC07 – khóa tài khoản Shipper đang giữ đơn đi giao.
 * Bưu cục không được tạm ngừng khi còn đơn chưa hoàn tất (toggle-hub-status), nhưng Shipper đang cầm đơn
 * vẫn bị khóa được → đơn kẹt ở OUT_FOR_DELIVERY, không ai xử lý tiếp.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CreateOrderUseCase } from '../../src/application/use-cases/orders';
import { AssignOrdersToShipperUseCase } from '../../src/application/use-cases/shipments';
import { ToggleStaffStatusUseCase } from '../../src/application/use-cases/staff';
import { InMemoryOrderRepository, InMemoryUserRepository, InMemoryHubRepository } from './mocks/in-memory-repositories';
import type { SecurityContext } from '../../src/application/interfaces/security-context.interface';
import { User } from '../../src/domain/entities/user.entity';
import { Hub } from '../../src/domain/entities/hub.entity';
import { PhoneNumber } from '../../src/domain/value-objects/phone-number.vo';
import { USER_ROLE } from '../../src/domain/constants/roles.constant';
import { USER_STATUS } from '../../src/domain/constants/user-status.constant';
import { HUB_STATUS } from '../../src/domain/constants/hub-status.constant';
import { PAYMENT_BY } from '../../src/domain/constants/payment.constant';

const manager: SecurityContext = { userId: 'mgr-01', username: 'manager_cg', role: USER_ROLE.HUB_MANAGER, hubId: 'hub-01' };

describe('DR review – UC07 khóa Shipper đang giữ đơn', () => {
  let orderRepo: InMemoryOrderRepository;
  let userRepo: InMemoryUserRepository;
  let hubRepo: InMemoryHubRepository;

  beforeEach(async () => {
    orderRepo = new InMemoryOrderRepository();
    userRepo = new InMemoryUserRepository();
    hubRepo = new InMemoryHubRepository();
    await hubRepo.save(new Hub({
      id: 'hub-01', code: 'HUB-HAN-01', name: 'Trạm Cầu Giấy', address: '10 Cầu Giấy', province: 'Hà Nội',
      district: 'Cầu Giấy', ward: 'Dịch Vọng', phone: PhoneNumber.create('02412345678'), status: HUB_STATUS.ACTIVE,
    }));
    for (const [id, username, role, phone] of [
      ['mgr-01', 'manager_cg', USER_ROLE.HUB_MANAGER, '0900000001'],
      ['ship-01', 'shipper01', USER_ROLE.SHIPPER, '0912345678'],
      ['ship-02', 'shipper02', USER_ROLE.SHIPPER, '0912345679'],
    ] as const) {
      await userRepo.save(new User({
        id, username, passwordHash: 'pass', fullName: username, email: `${username}@delivery.vn`,
        phone: PhoneNumber.create(phone), role, status: USER_STATUS.ACTIVE, hubId: 'hub-01',
      }));
    }
    const created = await new CreateOrderUseCase(orderRepo, hubRepo).execute({
      currentHubId: 'hub-01', senderName: 'Shop A', senderPhone: '0912345678', senderAddress: 'HN',
      receiverName: 'Khách B', receiverPhone: '0987654321', receiverAddress: 'HN', receiverProvince: 'Hà Nội',
      receiverDistrict: 'Cầu Giấy', weightGram: 500, lengthCm: 10, widthCm: 10, heightCm: 10,
      codAmount: 480000, paymentBy: PAYMENT_BY.RECEIVER,
    }, manager);
    assert.equal(created.success, true);
    if (!created.success) return;
    const assigned = await new AssignOrdersToShipperUseCase(orderRepo, userRepo)
      .execute({ orderIds: [created.data.id], shipperId: 'ship-01', hubId: 'hub-01' }, manager);
    assert.equal(assigned.success, true, 'shipper01 đang giữ 1 đơn đi giao');
  });

  it('TC-DR-08: không được khóa Shipper đang giữ đơn OUT_FOR_DELIVERY', async () => {
    const res = await new ToggleStaffStatusUseCase(userRepo, orderRepo)
      .execute({ id: 'ship-01', status: USER_STATUS.LOCKED }, manager);
    const shipper = await userRepo.findById('ship-01');
    assert.equal(res.success, false, 'Shipper đang giữ đơn vẫn bị khóa');
    assert.equal(shipper?.getStatus(), USER_STATUS.ACTIVE);
  });

  it('TC-DR-09 (hồi quy): Shipper không giữ đơn nào vẫn khóa được bình thường', async () => {
    const res = await new ToggleStaffStatusUseCase(userRepo, orderRepo)
      .execute({ id: 'ship-02', status: USER_STATUS.LOCKED }, manager);
    assert.equal(res.success, true);
  });
});

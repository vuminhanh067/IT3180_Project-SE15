/**
 * @file review_dr_mark_failed_final_attempt.test.ts
 * @description DR review (SE_18 – Vũ Minh Ánh): UC19 – khách từ chối nhận ở lần giao cuối.
 * Tái hiện lỗi: lần giao thứ 3 (deliveryAttempts = 2) + lý do CUSTOMER_REJECTED
 * → use case trả lỗi thay vì chuyển đơn sang RETURN_PENDING.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CheckInHubUseCase,
  AssignOrdersToShipperUseCase,
  MarkFailedAttemptUseCase,
} from '../../src/application/use-cases/shipments';
import { CreateOrderUseCase } from '../../src/application/use-cases/orders';
import type { SecurityContext } from '../../src/application/interfaces/security-context.interface';
import { InMemoryOrderRepository, InMemoryUserRepository, InMemoryHubRepository } from './mocks/in-memory-repositories';
import { User } from '../../src/domain/entities/user.entity';
import { Hub } from '../../src/domain/entities/hub.entity';
import { PhoneNumber } from '../../src/domain/value-objects/phone-number.vo';
import { USER_ROLE } from '../../src/domain/constants/roles.constant';
import { USER_STATUS } from '../../src/domain/constants/user-status.constant';
import { HUB_STATUS } from '../../src/domain/constants/hub-status.constant';
import { ORDER_STATUS } from '../../src/domain/constants/order-status.constant';
import { PAYMENT_BY } from '../../src/domain/constants/payment.constant';
import { DELIVERY_FAILURE_REASON, type DeliveryFailureReason } from '../../src/domain/constants/failure-reasons.constant';

const staff: SecurityContext = { userId: 'staff-01', username: 'staff01', role: USER_ROLE.HUB_STAFF, hubId: 'hub-01' };
const shipper: SecurityContext = { userId: 'ship-01', username: 'shipper01', role: USER_ROLE.SHIPPER, hubId: 'hub-01' };

describe('DR review – UC19 MarkFailedAttempt ở lần giao cuối', () => {
  let orderRepo: InMemoryOrderRepository;
  let userRepo: InMemoryUserRepository;
  let hubRepo: InMemoryHubRepository;
  let orderId: string;
  let trackingCode: string;

  beforeEach(async () => {
    orderRepo = new InMemoryOrderRepository();
    userRepo = new InMemoryUserRepository();
    hubRepo = new InMemoryHubRepository();
    await hubRepo.save(new Hub({
      id: 'hub-01', code: 'HUB-HAN-01', name: 'Trạm Cầu Giấy', address: '10 Cầu Giấy', province: 'Hà Nội',
      district: 'Cầu Giấy', ward: 'Dịch Vọng', phone: PhoneNumber.create('02412345678'), status: HUB_STATUS.ACTIVE,
    }));
    await userRepo.save(new User({
      id: 'ship-01', username: 'shipper01', passwordHash: 'pass', fullName: 'Nguyễn Văn Shipper',
      email: 'shipper01@delivery.vn', phone: PhoneNumber.create('0912345678'), role: USER_ROLE.SHIPPER,
      status: USER_STATUS.ACTIVE, hubId: 'hub-01',
    }));
    const created = await new CreateOrderUseCase(orderRepo, hubRepo).execute({
      currentHubId: 'hub-01', senderName: 'Shop A', senderPhone: '0912345678', senderAddress: 'HN',
      receiverName: 'Khách B', receiverPhone: '0987654321', receiverAddress: 'HN', receiverProvince: 'Hà Nội',
      receiverDistrict: 'Cầu Giấy', weightGram: 500, lengthCm: 10, widthCm: 10, heightCm: 10,
      codAmount: 150000, paymentBy: PAYMENT_BY.RECEIVER,
    }, staff);
    assert.equal(created.success, true);
    if (!created.success) return;
    orderId = created.data.id;
    trackingCode = created.data.trackingCode;
  });

  async function dispatch() {
    const res = await new AssignOrdersToShipperUseCase(orderRepo, userRepo)
      .execute({ orderIds: [orderId], shipperId: 'ship-01', hubId: 'hub-01' }, staff);
    assert.equal(res.success, true, 'gán shipper phải thành công');
  }

  async function fail(reason: DeliveryFailureReason) {
    return new MarkFailedAttemptUseCase(orderRepo).execute({ orderId, failureReason: reason }, shipper);
  }

  async function failTwiceThenRedispatch() {
    for (let i = 0; i < 2; i++) {
      await dispatch();
      const r = await fail(DELIVERY_FAILURE_REASON.CUSTOMER_UNREACHABLE);
      assert.equal(r.success, true);
      if (r.success) assert.equal(r.data.status, ORDER_STATUS.FAILED_ATTEMPT);
      const back = await new CheckInHubUseCase(orderRepo, hubRepo).execute({ trackingCode, hubId: 'hub-01' }, staff);
      assert.equal(back.success, true, 'nhập kho lại phải thành công');
    }
    await dispatch();                                   // lần giao thứ 3
  }

  it('TC-DR-01: lần 3, khách từ chối nhận → RETURN_PENDING, deliveryAttempts = 3', async () => {
    await failTwiceThenRedispatch();
    const res = await fail(DELIVERY_FAILURE_REASON.CUSTOMER_REJECTED);
    assert.equal(res.success, true, res.success ? '' : `use case trả lỗi: ${res.error}`);
    if (res.success) {
      assert.equal(res.data.status, ORDER_STATUS.RETURN_PENDING);
      assert.equal(res.data.isReturnPending, true);
      assert.equal(res.data.deliveryAttempts, 3);
    }
    const saved = await orderRepo.findById(orderId);
    assert.equal(saved?.getCurrentStatus(), ORDER_STATUS.RETURN_PENDING);
  });

  it('TC-DR-02 (hồi quy): lần 3, không liên lạc được → RETURN_PENDING như cũ', async () => {
    await failTwiceThenRedispatch();
    const res = await fail(DELIVERY_FAILURE_REASON.CUSTOMER_UNREACHABLE);
    assert.equal(res.success, true);
    if (res.success) assert.equal(res.data.status, ORDER_STATUS.RETURN_PENDING);
  });

  it('TC-DR-03 (hồi quy): lần 1, khách từ chối nhận → RETURN_PENDING, deliveryAttempts = 1', async () => {
    await dispatch();
    const res = await fail(DELIVERY_FAILURE_REASON.CUSTOMER_REJECTED);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.status, ORDER_STATUS.RETURN_PENDING);
      assert.equal(res.data.deliveryAttempts, 1);
    }
  });
});
